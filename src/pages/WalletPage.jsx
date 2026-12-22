import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  fetchAllClearinghouseStates,
  fetchAllMids,
  fetchAllOpenOrders,
  fetchDelegatorSummary,
  fetchPortfolio,
  fetchSpotClearinghouseState,
  fetchAllUserFills,
  fetchSpotMetaAndAssetCtxs,
  fetchSubAccounts,
  fetchTwapHistory,
  fetchUserFills,
  fetchUserNonFundingLedgerUpdates,
} from "../api/hyperliquid";
import { fetchWalletNotionalDeltas, fetchWalletResolve } from "../api/qwantify";
import ButtonGroup from "../components/ButtonGroup";
import DeferredMount from "../components/DeferredMount";
import PromptSuspense from "../components/PromptSuspense";
import WalletPickerPanel from "../components/WalletPickerPanel";
import {
  WalletErrorState,
  WalletHoldingsPanel,
  WalletNotionalDeltasPanel,
  WalletOrdersPanel,
  WalletOverviewGrid,
  WalletPerformanceBreakdownPanel,
  WalletPositionsPanel,
  WalletStatisticsPanel,
  WalletTradesPanel,
  WalletTransactionsPanel,
} from "../components/WalletPanels";
import { usePollingResource } from "../hooks/usePollingResource";
import { cx } from "../lib/cx";
import { eagerPart } from "../lib/lazyPage";
import {
  PERFORMANCE_METRIC_OPTIONS,
  PERFORMANCE_RANGE_OPTIONS,
  PERFORMANCE_SCOPE_OPTIONS,
  WALLET_TABS,
  buildAssetPerformanceRows,
  buildCompositionSlices,
  buildHoldingsSnapshot,
  buildOpenOrderGroups,
  buildPerformanceSeries,
  buildPositionSnapshot,
  buildTradeRows,
  buildTradeStatistics,
  buildTransactionRows,
  buildWalletMetrics,
  getAllTimeStart,
  isValidEvmAddress,
  normalizePortfolio,
  resolveHypeMid,
} from "../lib/wallet";
import { formatCurrency, shortAddress } from "../lib/formatters";

const WalletPerformanceChart = eagerPart(() => import("../components/WalletPerformanceChart"));
const WalletCompositionCard = eagerPart(() => import("../components/WalletCompositionCard"));

function panelStatus(resource, label) {
  const detail = resource.error instanceof Error ? ` ${resource.error.message}` : "";
  return {
    loading: resource.isLoading,
    error: resource.error ? `Unable to load ${label}.${detail}` : null,
    onRetry: resource.retry,
  };
}

function ChartLoadingState({ height = 340 }) {
  return (
    <div
      className="flex items-center justify-center rounded-sm border border-border/60 bg-card text-sm text-muted-foreground"
      style={{ height }}
    >
      Loading chart...
    </div>
  );
}

function CompositionLoadingState() {
  return <ChartLoadingState height={304} />;
}

export default function WalletPage() {
  const { address: routeAddress = "" } = useParams();
  const walletAddress = routeAddress.trim();
  const navigate = useNavigate();

  const [selectedTab, setSelectedTab] = useState("positions");
  const [performanceMetric, setPerformanceMetric] = useState("pnl");
  const [performanceScope, setPerformanceScope] = useState("total");
  const [performanceRange, setPerformanceRange] = useState("all");
  const [positionsView, setPositionsView] = useState("table");
  const [walletInput, setWalletInput] = useState(walletAddress);

  const validAddress = isValidEvmAddress(walletAddress);
  const normalizedWalletAddress = walletAddress.toLowerCase();
  const walletCachePrefix = normalizedWalletAddress || "wallet";

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Hyperliquid";

    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    setWalletInput(walletAddress);
  }, [walletAddress]);

  const handleWalletJump = (nextWalletAddress) => {
    navigate(`/wallets/${encodeURIComponent(nextWalletAddress)}`);
  };

  const resolveResource = usePollingResource(
    () => fetchWalletResolve(walletAddress),
    [walletAddress],
    {
      enabled: validAddress,
      cacheKey: `${walletCachePrefix}:resolve`,
      staleTimeMs: 300_000,
    },
  );

  const positionsResource = usePollingResource(
    () => fetchAllClearinghouseStates({ user: walletAddress }),
    [walletAddress],
    {
      enabled: validAddress,
      initialData: [],
      cacheKey: `${walletCachePrefix}:positions`,
      staleTimeMs: 15_000,
    },
  );

  const portfolioResource = usePollingResource(
    async () => {
      const result = await fetchPortfolio({ user: walletAddress });
      if (!Array.isArray(result)) {
        throw new Error("Portfolio data is missing.");
      }
      return result;
    },
    [walletAddress],
    {
      enabled: validAddress,
      cacheKey: `${walletCachePrefix}:portfolio`,
      staleTimeMs: 15_000,
    },
  );

  const holdingsBundleResource = usePollingResource(
    async () => {
      const [spotMetaAndAssetCtxs, spotState, subAccounts, stakingSummary, mids] = await Promise.all([
        fetchSpotMetaAndAssetCtxs(),
        fetchSpotClearinghouseState({ user: walletAddress }),
        fetchSubAccounts({ user: walletAddress }),
        fetchDelegatorSummary({ user: walletAddress }),
        fetchAllMids(),
      ]);

      if (!Array.isArray(spotState?.balances) || !stakingSummary || !Array.isArray(spotMetaAndAssetCtxs?.[1])) {
        throw new Error("Spot or staking data is incomplete.");
      }

      return {
        spotMetaAndAssetCtxs,
        spotState,
        subAccounts,
        stakingSummary,
        hypeMid: resolveHypeMid(mids),
      };
    },
    [walletAddress],
    {
      enabled: validAddress,
      cacheKey: `${walletCachePrefix}:holdings-bundle`,
      staleTimeMs: 15_000,
    },
  );

  const openOrdersResource = usePollingResource(
    () => fetchAllOpenOrders({ user: walletAddress }),
    [walletAddress],
    {
      enabled: validAddress && selectedTab === "orders",
      initialData: [],
      cacheKey: `${walletCachePrefix}:orders`,
      staleTimeMs: 15_000,
    },
  );

  const fillsResource = usePollingResource(
    () => fetchUserFills({ user: walletAddress, aggregateByTime: true }),
    [walletAddress],
    {
      enabled: validAddress && ["performance", "statistics"].includes(selectedTab),
      initialData: [],
      cacheKey: `${walletCachePrefix}:fills`,
      staleTimeMs: 15_000,
    },
  );

  // Trades tab pulls the wallet's full retained fill history (paginated), so the
  // counts and aggregation match what the live API can serve. It's heavier than
  // the recent-2000 `fillsResource`, so it polls less frequently.
  const tradeFillsResource = usePollingResource(
    () => fetchAllUserFills({ user: walletAddress }),
    [walletAddress],
    {
      enabled: validAddress && selectedTab === "trades",
      initialData: [],
      cacheKey: `${walletCachePrefix}:all-fills`,
      staleTimeMs: 60_000,
    },
  );

  const twapHistoryResource = usePollingResource(
    () => fetchTwapHistory({ user: walletAddress }),
    [walletAddress],
    {
      enabled: validAddress && selectedTab === "trades",
      initialData: [],
      cacheKey: `${walletCachePrefix}:twap-history`,
      staleTimeMs: 30_000,
    },
  );

  const transactionsResource = usePollingResource(
    () =>
      fetchUserNonFundingLedgerUpdates({
        user: walletAddress,
        startTime: getAllTimeStart(),
        endTime: Date.now(),
      }),
    [walletAddress],
    {
      enabled: validAddress && selectedTab === "transactions",
      initialData: [],
      cacheKey: `${walletCachePrefix}:transactions`,
      staleTimeMs: 15_000,
    },
  );

  const resolvedWallet = resolveResource.data?.myWallet ?? resolveResource.data?.systemWallet ?? null;
  const walletId = resolvedWallet?.id ?? null;

  const notionalDeltasResource = usePollingResource(
    () => fetchWalletNotionalDeltas(walletId),
    [walletId],
    {
      enabled: Boolean(walletId),
      cacheKey: walletId ? `wallet:${walletId}:notional-deltas` : "",
      staleTimeMs: 30_000,
    },
  );

  const portfolio = useMemo(() => normalizePortfolio(portfolioResource.data), [portfolioResource.data]);
  const positionSnapshot = useMemo(
    () => buildPositionSnapshot(positionsResource.data),
    [positionsResource.data],
  );

  const holdingsSnapshot = useMemo(() => {
    if (!holdingsBundleResource.data) {
      return null;
    }

    return buildHoldingsSnapshot(holdingsBundleResource.data);
  }, [holdingsBundleResource.data]);

  const walletMetrics = useMemo(
    () =>
      buildWalletMetrics({
        portfolio,
        holdingsSnapshot,
        stakingSummary: holdingsBundleResource.data?.stakingSummary,
        hypeMid: holdingsBundleResource.data?.hypeMid,
        positionSnapshot: positionsResource.hasLoaded ? positionSnapshot : null,
      }),
    [portfolio, holdingsSnapshot, holdingsBundleResource.data, positionSnapshot, positionsResource.hasLoaded],
  );

  const compositionSlices = useMemo(
    () => buildCompositionSlices(walletMetrics),
    [walletMetrics],
  );

  const performanceSeries = useMemo(
    () => buildPerformanceSeries(portfolio, performanceScope, performanceRange, performanceMetric),
    [performanceMetric, performanceRange, performanceScope, portfolio],
  );

  const orderGroups = useMemo(
    () => buildOpenOrderGroups(openOrdersResource.data),
    [openOrdersResource.data],
  );

  const tradeRows = useMemo(() => buildTradeRows(tradeFillsResource.data), [tradeFillsResource.data]);
  const assetPerformanceRows = useMemo(
    () => buildAssetPerformanceRows(fillsResource.data),
    [fillsResource.data],
  );
  const tradeStatistics = useMemo(
    () => buildTradeStatistics(fillsResource.data),
    [fillsResource.data],
  );
  const transactionRows = useMemo(
    () => buildTransactionRows(transactionsResource.data, walletAddress),
    [transactionsResource.data, walletAddress],
  );

  const renderWalletTabs = (embedded = false) => (
    <div className={cx("qf-wallet-tabs", embedded ? "qf-wallet-tabs--embedded" : "qf-wallet-tabs--standalone")}>
      <div className="relative">
        <div className="flex overflow-x-auto pb-px scrollbar-hide">
          {WALLET_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setSelectedTab(tab.value)}
              className={cx(
                "qf-wallet-tab whitespace-nowrap transition-colors",
                selectedTab === tab.value && "is-active",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-card to-transparent sm:hidden" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-card to-transparent sm:hidden" />
      </div>
    </div>
  );

  if (!validAddress) {
    return (
      <div className="space-y-6">
        <WalletPickerPanel
          value={walletInput}
          onChange={setWalletInput}
          onSubmit={handleWalletJump}
        />

        <div className="rounded-sm border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          Invalid EVM wallet address.
        </div>
      </div>
    );
  }

  const failedSources = [
    ["portfolio", portfolioResource],
    ["holdings", holdingsBundleResource],
    ["positions", positionsResource],
  ].filter(([, resource]) => resource.error);
  const hasUnpricedBalances = holdingsSnapshot?.holdings.some(
    (holding) => holding.total !== 0 && holding.valueUsd === null,
  );
  const composition = compositionSlices.length ? (
    <DeferredMount fallback={<CompositionLoadingState />}>
      <PromptSuspense fallback={<CompositionLoadingState />}>
        <WalletCompositionCard slices={compositionSlices} />
      </PromptSuspense>
    </DeferredMount>
  ) : portfolioResource.isLoading || holdingsBundleResource.isLoading ? (
    <CompositionLoadingState />
  ) : (
    <div className="rounded-sm border border-border bg-card p-4 text-sm text-muted-foreground">
      Account composition unavailable.
    </div>
  );

  return (
    <div className="space-y-6">
      {resolveResource.error ? (
        <WalletErrorState
          message={panelStatus(resolveResource, "wallet details").error}
          onRetry={resolveResource.retry}
        />
      ) : null}

      <div className="space-y-1">
        <h2 className="text-xl font-light text-foreground">Account Overview</h2>
        <p className="text-xs text-muted-foreground">Snapshot • Spot + Perps + Staked</p>
      </div>

      {failedSources.length > 0 ? (
        <WalletErrorState
          message={`Account overview incomplete. Unable to load ${failedSources.map(([label]) => label).join(", ")}.`}
          onRetry={() => failedSources.forEach(([, resource]) => resource.retry())}
        />
      ) : null}
      {hasUnpricedBalances ? (
        <p className="text-xs text-muted-foreground">
          Equity and allocation exclude spot balances without a price. See Holdings for details.
        </p>
      ) : null}
      <div className="lg:hidden">{composition}</div>

      <WalletOverviewGrid
        metrics={walletMetrics}
        slices={compositionSlices}
        portfolioLoading={portfolioResource.isLoading}
        holdingsLoading={holdingsBundleResource.isLoading}
        positionsLoading={positionsResource.isLoading}
      />

      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-light text-foreground">Performance &amp; Allocation</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Perp or perp + spot PnL history alongside account mix.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="rounded-sm border border-border bg-card">
            <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-foreground">Performance chart</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ButtonGroup
                  kind="segmented"
                  size="sm"
                  value={performanceMetric}
                  onChange={setPerformanceMetric}
                  options={PERFORMANCE_METRIC_OPTIONS}
                />
                <ButtonGroup
                  kind="segmented"
                  size="sm"
                  value={performanceScope}
                  onChange={setPerformanceScope}
                  options={PERFORMANCE_SCOPE_OPTIONS}
                />
                <ButtonGroup
                  kind="segmented"
                  size="sm"
                  value={performanceRange}
                  onChange={setPerformanceRange}
                  options={PERFORMANCE_RANGE_OPTIONS}
                />
              </div>
            </div>

            <div className="p-4">
              {portfolioResource.error ? (
                <WalletErrorState
                  message={panelStatus(portfolioResource, "performance history").error}
                  onRetry={portfolioResource.retry}
                />
              ) : (
                <DeferredMount fallback={<ChartLoadingState />}>
                  <PromptSuspense fallback={<ChartLoadingState />}>
                    <WalletPerformanceChart
                      data={performanceSeries}
                      metric={performanceMetric}
                      loading={portfolioResource.isLoading}
                    />
                  </PromptSuspense>
                </DeferredMount>
              )}
            </div>
          </div>

          <div className="hidden lg:block">{composition}</div>
        </div>
      </div>

      {selectedTab === "positions" ? null : renderWalletTabs()}

      {selectedTab === "positions" ? (
        <WalletPositionsPanel
          tabs={renderWalletTabs(true)}
          snapshot={positionSnapshot}
          viewMode={positionsView}
          onViewModeChange={setPositionsView}
          {...panelStatus(positionsResource, "positions")}
        />
      ) : null}

      {selectedTab === "orders" ? (
        <WalletOrdersPanel
          groups={orderGroups}
          {...panelStatus(openOrdersResource, "open orders")}
        />
      ) : null}

      {selectedTab === "holdings" ? (
        <WalletHoldingsPanel
          snapshot={holdingsSnapshot}
          {...panelStatus(holdingsBundleResource, "holdings")}
        />
      ) : null}

      {selectedTab === "trades" ? (
        <WalletTradesPanel
          key={normalizedWalletAddress}
          fills={tradeRows}
          twaps={twapHistoryResource.data}
          {...panelStatus(tradeFillsResource, "trades")}
          twapStatus={panelStatus(twapHistoryResource, "TWAP history")}
        />
      ) : null}

      {selectedTab === "transactions" ? (
        <WalletTransactionsPanel
          key={normalizedWalletAddress}
          rows={transactionRows}
          {...panelStatus(transactionsResource, "transactions")}
          currentWalletAddress={walletAddress}
        />
      ) : null}

      {selectedTab === "performance" ? (
        <WalletPerformanceBreakdownPanel
          rows={assetPerformanceRows}
          {...panelStatus(fillsResource, "asset performance")}
        />
      ) : null}

      {selectedTab === "statistics" ? (
        <WalletStatisticsPanel
          stats={tradeStatistics}
          {...panelStatus(fillsResource, "trade statistics")}
        />
      ) : null}

      {walletId ? (
        <WalletNotionalDeltasPanel
          payload={notionalDeltasResource.data}
          {...panelStatus(notionalDeltasResource, "notional deltas")}
        />
      ) : null}

      <div className="rounded-sm border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        Wallet {shortAddress(walletAddress)} • Spot value {formatCurrency(walletMetrics.spotUsd, 2)} •
        Perp equity {formatCurrency(walletMetrics.perpsEquityUsd, 2)}
      </div>
    </div>
  );
}
