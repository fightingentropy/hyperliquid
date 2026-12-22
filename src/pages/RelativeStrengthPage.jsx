import { useEffect, useMemo, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { fetchRelativeStrengthMarkets, fetchRelativeStrengthUniverse } from "../api/hyperliquid";
import ButtonGroup from "../components/ButtonGroup";
import DeferredMount from "../components/DeferredMount";
import MetricCard from "../components/MetricCard";
import PromptSuspense from "../components/PromptSuspense";
import RelativeStrengthConfigModal from "../components/RelativeStrengthConfigModal";
import { usePollingResource } from "../hooks/usePollingResource";
import { eagerPart } from "../lib/lazyPage";
import { readStorageItem, writeStorageItem } from "../lib/safeStorage";
import { formatPercent, formatSignedPercent } from "../lib/formatters";
import {
  DEFAULT_RELATIVE_STRENGTH_FOCUS,
  DEFAULT_RELATIVE_STRENGTH_SCOPE,
  DEFAULT_RELATIVE_STRENGTH_UNIVERSE_SIZE,
  DEFAULT_RELATIVE_STRENGTH_WINDOW,
  RELATIVE_STRENGTH_MARKET_OPTIONS,
  RELATIVE_STRENGTH_UNIVERSE_OPTIONS,
  RELATIVE_STRENGTH_WINDOW_OPTIONS,
  buildRelativeStrengthModel,
  buildRelativeStrengthSnapshot,
  isRelativeStrengthAutoExcluded,
  resolveRelativeStrengthFocus,
} from "../lib/relativeStrength";

const RelativeStrengthChart = eagerPart(() => import("../components/RelativeStrengthChart"));
const RELATIVE_STRENGTH_MODEL_STORAGE_KEY = "hl-stats.relativeStrengthModel.v1";

function uniqueSymbols(symbols) {
  return Array.from(
    new Set(
      symbols
        .map((symbol) => String(symbol ?? "").trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}

function optionValueExists(options, value) {
  return options.some((option) => option.value === value);
}

function readStoredRelativeStrengthModel() {
  const fallback = {
    chartWindow: DEFAULT_RELATIVE_STRENGTH_WINDOW,
    marketScope: DEFAULT_RELATIVE_STRENGTH_SCOPE,
    universeSize: DEFAULT_RELATIVE_STRENGTH_UNIVERSE_SIZE,
    benchmarkSymbol: DEFAULT_RELATIVE_STRENGTH_FOCUS,
    selectedSymbols: null,
  };

  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const parsed = JSON.parse(readStorageItem(RELATIVE_STRENGTH_MODEL_STORAGE_KEY));

    if (!parsed || typeof parsed !== "object") {
      return fallback;
    }

    const selectedSymbols = Array.isArray(parsed.selectedSymbols)
      ? uniqueSymbols(parsed.selectedSymbols)
      : fallback.selectedSymbols;
    const rawBenchmark = String(parsed.benchmarkSymbol ?? fallback.benchmarkSymbol).toUpperCase();
    const benchmarkSymbol = selectedSymbols?.length
      ? resolveRelativeStrengthFocus(selectedSymbols.map((symbol) => ({ symbol })), rawBenchmark)
      : isRelativeStrengthAutoExcluded(rawBenchmark) ? fallback.benchmarkSymbol : rawBenchmark;

    return {
      chartWindow: optionValueExists(RELATIVE_STRENGTH_WINDOW_OPTIONS, parsed.chartWindow)
        ? parsed.chartWindow
        : fallback.chartWindow,
      marketScope: optionValueExists(RELATIVE_STRENGTH_MARKET_OPTIONS, parsed.marketScope)
        ? parsed.marketScope
        : fallback.marketScope,
      universeSize: optionValueExists(RELATIVE_STRENGTH_UNIVERSE_OPTIONS, parsed.universeSize)
        ? parsed.universeSize
        : fallback.universeSize,
      benchmarkSymbol,
      selectedSymbols,
    };
  } catch {
    return fallback;
  }
}

function writeStoredRelativeStrengthModel(model) {
  if (typeof window === "undefined") {
    return;
  }

  writeStorageItem(RELATIVE_STRENGTH_MODEL_STORAGE_KEY, JSON.stringify(model));
}

function metricTone(value) {
  if (!Number.isFinite(value) || value === 0) {
    return "neutral";
  }

  return value > 0 ? "positive" : "negative";
}

function routeErrorMessage(error, fallback) {
  return error instanceof Error ? error.message : fallback;
}

function formatAssetMove(asset) {
  if (!asset) {
    return "—";
  }

  return `${asset.symbol} ${formatSignedPercent(asset.latestChange)}`;
}

function formatRefreshLabel(asOf) {
  if (!Number.isFinite(asOf)) {
    return "Waiting for market data";
  }

  return `Updated ${new Date(asOf).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function ChartLoadingState({ height = 640 }) {
  return (
    <div
      className="flex items-center justify-center rounded-sm border border-border bg-card p-6 text-sm text-muted-foreground"
      style={{ height }}
    >
      Loading relative-strength chart…
    </div>
  );
}

export default function RelativeStrengthPage() {
  const [initialModel] = useState(readStoredRelativeStrengthModel);
  const [chartWindow, setChartWindow] = useState(initialModel.chartWindow);
  const [marketScope, setMarketScope] = useState(initialModel.marketScope);
  const [universeSize, setUniverseSize] = useState(initialModel.universeSize);
  // Applying a model can add a market. Clicking an existing line only changes the highlight.
  const [modelVersion, setModelVersion] = useState(0);
  const [selectedBenchmark, setSelectedBenchmark] = useState(initialModel.benchmarkSymbol);
  const [selectedSymbols, setSelectedSymbols] = useState(initialModel.selectedSymbols);
  const [hiddenSymbols, setHiddenSymbols] = useState(() => new Set());
  const [showRanking, setShowRanking] = useState(true);
  const [modelOpen, setModelOpen] = useState(false);

  const resource = usePollingResource(
    ({ isRetry }) =>
      fetchRelativeStrengthUniverse({
        chartWindow,
        retryMissing: isRetry,
        limit: universeSize,
        marketScope,
        benchmarkSymbol: selectedBenchmark,
        includedSymbols: selectedSymbols,
      }),
    [chartWindow, marketScope, universeSize, modelVersion],
    // The individual candle cache handles reuse. On the next poll or size
    // change, pin the latest highlight even if it has fallen out of the top N.
    { intervalMs: 300_000 },
  );
  const marketsResource = usePollingResource(
    () => fetchRelativeStrengthMarkets({ marketScope: "combined" }),
    [],
    {
      intervalMs: 300_000,
      cacheKey: "relative-strength:markets:combined",
      staleTimeMs: 300_000,
    },
  );

  const model = useMemo(
    () => buildRelativeStrengthModel(resource.data?.assets ?? [], chartWindow, hiddenSymbols),
    [resource.data, chartWindow, hiddenSymbols],
  );
  const hiddenCount = model.assets.length - model.visibleAssets.length;
  const missingSymbols = resource.data?.missingSymbols ?? [];
  const benchmarkSymbol = missingSymbols.some((symbol) => symbol.toUpperCase() === selectedBenchmark.toUpperCase())
    ? selectedBenchmark
    : resolveRelativeStrengthFocus(model.assets, selectedBenchmark) ?? selectedBenchmark;

  useEffect(() => {
    writeStoredRelativeStrengthModel({
      chartWindow,
      marketScope,
      universeSize,
      benchmarkSymbol,
      selectedSymbols,
    });
  }, [benchmarkSymbol, chartWindow, marketScope, selectedSymbols, universeSize]);

  const snapshot = useMemo(
    () => buildRelativeStrengthSnapshot(model.assets, benchmarkSymbol),
    [benchmarkSymbol, model.assets],
  );
  const activeSymbols = useMemo(
    () => uniqueSymbols(model.assets.map((asset) => asset.symbol)),
    [model.assets],
  );
  const availableMarkets = marketsResource.data?.markets ?? resource.data?.markets ?? [];
  const customModelActive = Boolean(selectedSymbols?.length);

  const handleToggleVisibility = (symbol) => {
    setHiddenSymbols((previous) => {
      const next = new Set(previous);
      if (next.has(symbol)) {
        next.delete(symbol);
      } else {
        next.add(symbol);
      }
      return next;
    });
  };

  const handleApplyModel = (nextModel) => {
    setHiddenSymbols(new Set());
    const nextSelected = nextModel.selectedSymbols?.length ? nextModel.selectedSymbols : null;
    const nextBenchmark =
      !nextSelected && isRelativeStrengthAutoExcluded(nextModel.benchmarkSymbol)
        ? DEFAULT_RELATIVE_STRENGTH_FOCUS
        : nextModel.benchmarkSymbol;
    setMarketScope(nextModel.marketScope);
    setSelectedSymbols(nextSelected);
    setModelVersion((version) => version + 1);
    setSelectedBenchmark(nextBenchmark);
  };

  const handleMarketScopeChange = (nextScope) =>
    handleApplyModel({ marketScope: nextScope, benchmarkSymbol });

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div className="max-w-3xl">
            <p className="text-sm text-muted-foreground">
              Relative performance for the most active Hyperliquid perp markets and XYZ Markets
              HIP-3 TradFi perps. Every line is rebased to 0% at the start of the selected window
              so leadership, breadth, and laggards stand out immediately.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <ButtonGroup
              kind="segmented"
              options={RELATIVE_STRENGTH_MARKET_OPTIONS}
              value={marketScope}
              onChange={handleMarketScopeChange}
              size="sm"
            />
            <ButtonGroup
              kind="segmented"
              options={RELATIVE_STRENGTH_WINDOW_OPTIONS}
              value={chartWindow}
              onChange={setChartWindow}
              uppercase
            />
            {customModelActive ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-sm bg-muted px-3 py-1.5 text-xs font-medium text-foreground">
                  Custom {selectedSymbols.length} {selectedSymbols.length === 1 ? "asset" : "assets"}
                </span>
                <button
                  type="button"
                  onClick={() => handleMarketScopeChange(marketScope)}
                  className="rounded-sm px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-muted/50 hover:text-foreground"
                >
                  Auto
                </button>
              </div>
            ) : (
              <ButtonGroup
                kind="pills"
                options={RELATIVE_STRENGTH_UNIVERSE_OPTIONS}
                value={universeSize}
                onChange={setUniverseSize}
              />
            )}
            <button
              type="button"
              onClick={() => setModelOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-sm border border-border px-3 text-sm font-medium text-muted-foreground transition hover:bg-muted/50 hover:text-foreground"
            >
              <SlidersHorizontal className="size-4" />
              Model
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Leader"
            value={formatAssetMove(snapshot.leader)}
            tone={metricTone(snapshot.leader?.latestChange)}
            loading={resource.isLoading && !resource.data}
          />
          <MetricCard
            label="Benchmark"
            value={formatAssetMove(snapshot.focus)}
            tone={metricTone(snapshot.focus?.latestChange)}
            loading={resource.isLoading && !resource.data}
          />
          <MetricCard
            label="Market breadth"
            value={Number.isFinite(snapshot.breadthPercent) ? formatPercent(snapshot.breadthPercent) : "—"}
            tone={metricTone((snapshot.breadthPercent ?? 50) - 50)}
            loading={resource.isLoading && !resource.data}
          />
          <MetricCard
            label="Leader / laggard spread"
            value={Number.isFinite(snapshot.spreadPercent) ? formatPercent(snapshot.spreadPercent) : "—"}
            tone={metricTone(snapshot.spreadPercent)}
            loading={resource.isLoading && !resource.data}
          />
        </div>
      </section>

      {resource.error || missingSymbols.length ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-sm border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          <span>
            {resource.error
              ? routeErrorMessage(resource.error, "Unable to load relative-strength data.")
              : `Showing ${model.assets.length} of ${resource.data.requestedSymbols.length} markets. Missing candles for ${missingSymbols.join(", ")}.`}
            {resource.error && resource.data ? " Showing the last successful update." : null}
          </span>
          <button type="button" className="text-primary" onClick={resource.retry} disabled={resource.isRefreshing}>
            Retry
          </button>
        </div>
      ) : null}

      <section className="space-y-3">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-light text-foreground">Cross-market strength map</h2>
            <p className="text-sm text-muted-foreground">
              Click a symbol to set the benchmark. Use the eye icon to hide or show its line.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {model.assets.length ? (
              <button
                type="button"
                aria-controls="relative-strength-ranking"
                aria-expanded={showRanking}
                onClick={() => setShowRanking((shown) => !shown)}
                className="rounded-sm border border-border px-3 py-1.5 text-xs text-muted-foreground transition hover:bg-muted/50 hover:text-foreground"
              >
                {showRanking ? "Hide legend" : "Show legend"}
              </button>
            ) : null}
            {hiddenCount > 0 ? (
              <button
                type="button"
                onClick={() => setHiddenSymbols(new Set())}
                className="rounded-sm border border-border px-3 py-1.5 text-xs text-muted-foreground transition hover:bg-muted/50 hover:text-foreground"
              >
                Show all ({hiddenCount} hidden)
              </button>
            ) : null}
            <p className="text-xs uppercase tracking-[0.08em] text-muted-foreground">
              {resource.isRefreshing ? "Refreshing live candles…" : formatRefreshLabel(resource.data?.asOf)}
            </p>
          </div>
        </div>

        {resource.isLoading && !resource.data ? (
          <div className="rounded-sm border border-border bg-card p-6 text-sm text-muted-foreground">
            Loading relative-strength chart…
          </div>
        ) : null}

        {!resource.isLoading && !resource.error && !model.assets.length ? (
          <div className="rounded-sm border border-border bg-card p-6 text-sm text-muted-foreground">
            No relative-strength data is available right now.
          </div>
        ) : null}

        {model.assets.length ? (
          <DeferredMount fallback={<ChartLoadingState />}>
            <PromptSuspense fallback={<ChartLoadingState />}>
              <RelativeStrengthChart
                model={model}
                showRanking={showRanking}
                focusSymbol={benchmarkSymbol}
                onFocusChange={setSelectedBenchmark}
                onToggleVisibility={handleToggleVisibility}
              />
            </PromptSuspense>
          </DeferredMount>
        ) : null}
      </section>

      {modelOpen ? (
        <RelativeStrengthConfigModal
          markets={availableMarkets}
          marketScope={marketScope}
          benchmarkSymbol={benchmarkSymbol}
          selectedSymbols={selectedSymbols}
          activeSymbols={activeSymbols}
          onApply={handleApplyModel}
          onClose={() => setModelOpen(false)}
          isLoading={marketsResource.isLoading && !marketsResource.data}
        />
      ) : null}
    </div>
  );
}
