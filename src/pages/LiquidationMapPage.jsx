import { ExternalLink, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { fetchLiquidationMap, HYPERLIQUID_LIQUIDATION_SYMBOLS } from "../api/liquidations";
import LiquidationMapChart, {
  buildLiquidationChartModel,
} from "../components/LiquidationMapChart";
import MetricCard from "../components/MetricCard";
import { usePollingResource } from "../hooks/usePollingResource";
import { cx } from "../lib/cx";
import { formatNumber } from "../lib/intl";

const POLL_INTERVAL_MS = 60_000;
const PRICE_DELAY_MS = 3 * POLL_INTERVAL_MS;
const HYPERLIQUID_API_DOCS_URL =
  "https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals";
// The wallet list keeps leaderboard accounts with at least this much account value.
const MIN_WALLET_ACCOUNT_VALUE_LABEL = "$1M";

function formatPrice(value) {
  if (!Number.isFinite(value)) {
    return "—";
  }

  return `$${formatNumber(value, undefined, {
    maximumFractionDigits: value >= 1_000 ? 0 : 4,
  })}`;
}

function formatToken(value, symbol) {
  if (!Number.isFinite(value)) {
    return `0 ${symbol}`;
  }

  return `${formatNumber(value, undefined, {
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 3,
  })} ${symbol}`;
}

function formatTime(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return "—";
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(timestamp));
}

function describeSource(data) {
  const date = data?.sampledAt
    ? ` on ${new Date(data.sampledAt).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" })}`
    : "";
  const count = Number.isFinite(data?.walletsTracked) ? `${data.walletsTracked.toLocaleString()} ` : "";
  return `Sample of ${count}wallets worth at least ${MIN_WALLET_ACCOUNT_VALUE_LABEL} when selected${date}.`;
}

function routeErrorMessage(error, fallback) {
  return error instanceof Error ? error.message : fallback;
}

export default function LiquidationMapPage() {
  const [symbol, setSymbol] = useState("HYPE");

  const { data: snapshot, error, isLoading, isRefreshing, retry } = usePollingResource(
    () => fetchLiquidationMap({ symbol }),
    [symbol],
    { intervalMs: POLL_INTERVAL_MS },
  );

  // Polling can retain a previous response after a network error. Apply the
  // same cutoff to those rows as the server does to a new response.
  const data = useMemo(() => {
    if (!snapshot?.positionWindowMinutes) return snapshot;
    const cutoff = Date.now() - snapshot.positionWindowMinutes * 60_000;
    return { ...snapshot, rows: snapshot.rows.filter((row) => row.updateTime >= cutoff) };
  }, [snapshot, error]);
  const chartModel = useMemo(() => buildLiquidationChartModel(data), [data]);
  const hasChartData = chartModel.points.length > 1;
  const oldestPosition = data?.rows.reduce(
    (earliest, row) => row.updateTime ? Math.min(earliest, row.updateTime) : earliest,
    Infinity,
  );
  const priceDelayed = data && (!data.asOf || Date.now() - data.asOf > PRICE_DELAY_MS);
  const hasCoverage = Number.isFinite(data?.walletsChecked) && Number.isFinite(data?.walletsTracked);
  const partialCoverage = hasCoverage && data.walletsChecked < data.walletsTracked;
  const showTotals = hasChartData || (
    hasCoverage && !partialCoverage && !error && !data.sweepDelayed && snapshot.rows.length === 0
  );

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div className="max-w-3xl">
            <p className="text-sm text-muted-foreground">
              Liquidation levels of large Hyperliquid wallets, read from Hyperliquid&apos;s public
              API. The chart shows cumulative long and short liquidation size around the current
              price.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex h-9 items-center gap-2 rounded-sm border border-border bg-card px-3 text-sm text-muted-foreground">
              <span>Symbol</span>
              <select
                className="min-w-24 bg-transparent font-medium text-foreground outline-none"
                value={symbol}
                onChange={(event) => setSymbol(event.target.value)}
              >
                {HYPERLIQUID_LIQUIDATION_SYMBOLS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:cursor-default disabled:opacity-60"
              onClick={retry}
              disabled={isLoading || isRefreshing}
              title="Refresh liquidation map"
              aria-label="Refresh liquidation map"
            >
              <RefreshCw
                className={cx("size-4", (isLoading || isRefreshing) && "qf-spin")}
                aria-hidden="true"
              />
            </button>

            <a
              href={HYPERLIQUID_API_DOCS_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-card text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              title="Open Hyperliquid API docs"
              aria-label="Open Hyperliquid API docs"
            >
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Current price"
            value={formatPrice(data?.price)}
            loading={isLoading && !data}
          />
          <MetricCard
            label="Cumulative Long"
            value={showTotals ? formatToken(chartModel.totalLong, symbol) : "—"}
            tone="negative"
            loading={isLoading && !data}
          />
          <MetricCard
            label="Cumulative Short"
            value={showTotals ? formatToken(chartModel.totalShort, symbol) : "—"}
            tone="positive"
            loading={isLoading && !data}
          />
          <MetricCard
            label="Price updated"
            value={formatTime(data?.asOf)}
            tone={priceDelayed ? "negative" : "neutral"}
            loading={isLoading && !data}
          />
        </div>
      </section>

      {error ? (
        <div className="rounded-sm border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          {routeErrorMessage(error, "Unable to load liquidation-map data.")}
        </div>
      ) : null}

      <section className="rounded-sm border border-border bg-card">
        <div className="p-6 pb-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-light text-foreground">Hyperliquid liquidation map</h2>
              <p className="text-sm text-muted-foreground">{describeSource(data)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {hasCoverage && !error
                  ? `${data.walletsChecked.toLocaleString()} of ${data.walletsTracked.toLocaleString()} wallets checked in the past ${data.positionWindowMinutes} minutes. `
                  : null}
                Price levels are evenly spaced by rank.
              </p>
            </div>

            <p className="text-xs uppercase tracking-[0.08em] text-muted-foreground">
              {isRefreshing ? "Refreshing…" : Number.isFinite(oldestPosition)
                ? `Oldest position snapshot ${formatTime(oldestPosition)}`
                : null}
            </p>
          </div>
          {priceDelayed || partialCoverage || data?.sweepDelayed ? (
            <p role="status" className="mt-2 text-sm text-primary">
              {priceDelayed ? "The price feed is delayed. " : null}
              {partialCoverage || data.sweepDelayed ? "Wallet updates may be incomplete. " : null}
              {data.positionWindowMinutes ? `Positions older than ${data.positionWindowMinutes} minutes are excluded.` : null}
            </p>
          ) : null}
        </div>

        <div className="relative px-6 pb-6 pt-4">
          {hasChartData ? (
            <LiquidationMapChart
              model={chartModel}
              currentPrice={data.price}
              symbol={symbol}
              height={560}
            />
          ) : (
            <div className="flex min-h-[28rem] items-center justify-center rounded-sm border border-border/60 bg-card text-sm text-muted-foreground">
              {isLoading ? "Loading liquidation map" : "No liquidation map data"}
            </div>
          )}

          {(isLoading || isRefreshing) && hasChartData ? (
            <div className="absolute right-8 top-6 inline-flex items-center gap-2 rounded-sm border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-lg">
              <RefreshCw className="size-4 qf-spin" aria-hidden="true" />
              <span>Refreshing</span>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
