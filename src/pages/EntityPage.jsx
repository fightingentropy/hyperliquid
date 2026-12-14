import { useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import {
  fetchAllMids,
  fetchClearinghouseState,
  fetchDelegatorSummary,
  fetchSpotClearinghouseState,
  fetchSpotMetaAndAssetCtxs,
} from "../api/hyperliquid";
import { fetchEntity, fetchEntityWallets } from "../api/qwantify";
import { usePollingResource } from "../hooks/usePollingResource";
import { runWithConcurrency, withRetry } from "../lib/async";
import {
  describeNetWorthCoverage,
  MIN_DISPLAY_HYPE,
  normalizeEntity,
  normalizeEntityWallets,
  summarizeEntityBalances,
  summarizeWalletBalance,
  withWalletStaking,
} from "../lib/entities";
import { formatCount, formatCurrency, formatSignedCurrency, shortAddress } from "../lib/formatters";
import { buildSpotPriceMap, resolveHypeMid } from "../lib/wallet";
import { EntityDescription, EntityTypeBadge } from "./EntitiesPage";

// Balances: main perps + xyz equity perps + spot, three wallets at a time.
// Staking is a heavier Hyperliquid request, so it runs afterwards, two at a time.
const BALANCE_CONCURRENCY = 3;
const STAKING_CONCURRENCY = 2;
const EMPTY_BALANCES = { balances: {}, failed: {}, error: null };

const hypeAmount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function useEntityBalances(wallets) {
  const walletKey = wallets.map((wallet) => wallet.address).join(",");
  const [state, setState] = useState(EMPTY_BALANCES);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!walletKey) {
      setState(EMPTY_BALANCES);
      return undefined;
    }

    const addresses = walletKey.split(",");
    let cancelled = false;
    const isCancelled = () => cancelled;
    setState({ ...EMPTY_BALANCES, walletKey });

    const updateBalance = (address, balance) =>
      setState((previous) => ({
        ...previous,
        balances: { ...previous.balances, [address]: balance },
      }));
    const markFailed = (address, part) =>
      setState((previous) => ({
        ...previous,
        failed: { ...previous.failed, [address]: [...(previous.failed[address] ?? []), part] },
      }));

    (async () => {
      const [spotMetaAndAssetCtxs, mids] = await Promise.all([
        fetchSpotMetaAndAssetCtxs(),
        fetchAllMids(),
      ]);
      if (cancelled) {
        return;
      }
      const prices = buildSpotPriceMap(spotMetaAndAssetCtxs);
      const hypeMid = resolveHypeMid(mids);
      const loaded = new Map();

      await runWithConcurrency(addresses, BALANCE_CONCURRENCY, async (address) => {
        if (cancelled) {
          return;
        }
        try {
          const [main, xyz, spotState] = await withRetry(
            () =>
              Promise.all([
                fetchClearinghouseState({ user: address, dex: "" }),
                fetchClearinghouseState({ user: address, dex: "xyz" }),
                fetchSpotClearinghouseState({ user: address }),
              ]),
            { isCancelled },
          );
          if (!cancelled) {
            const balance = summarizeWalletBalance({
              clearinghouseEntries: [
                { dex: "", state: main },
                { dex: "xyz", state: xyz },
              ],
              spotState,
              prices,
            });
            loaded.set(address, balance);
            updateBalance(address, balance);
          }
        } catch {
          if (!cancelled) {
            markFailed(address, "balances");
          }
        }
      });

      await runWithConcurrency([...loaded.keys()], STAKING_CONCURRENCY, async (address) => {
        if (cancelled) {
          return;
        }
        try {
          const stakingSummary = await withRetry(
            () => fetchDelegatorSummary({ user: address }),
            { isCancelled },
          );
          if (!cancelled) {
            updateBalance(address, withWalletStaking(loaded.get(address), stakingSummary, hypeMid));
          }
        } catch {
          if (!cancelled) {
            markFailed(address, "staking");
          }
        }
      });
    })().catch((error) => {
      if (!cancelled) {
        setState((previous) => ({ ...previous, error }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [walletKey, retryNonce]);

  return {
    ...(state.walletKey === walletKey ? state : EMPTY_BALANCES),
    retry: () => setRetryNonce((nonce) => nonce + 1),
  };
}

function StatCard({ label, value, detail }) {
  return (
    <div className="rounded-sm border border-border bg-card p-4">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-2 text-2xl font-medium tabular-nums">{value}</div>
      {detail ? <div className="mt-1 text-xs text-muted-foreground">{detail}</div> : null}
    </div>
  );
}

function Pending() {
  return <span className="text-muted-foreground">···</span>;
}

export default function EntityPage() {
  const { entityId = "" } = useParams();

  const entityResource = usePollingResource(() => fetchEntity(entityId), [entityId], {
    enabled: Boolean(entityId),
    cacheKey: `entities:${entityId}`,
    staleTimeMs: 300_000,
  });
  const walletsResource = usePollingResource(() => fetchEntityWallets(entityId), [entityId], {
    enabled: Boolean(entityId),
    initialData: [],
    cacheKey: `entities:${entityId}:wallets`,
    staleTimeMs: 300_000,
  });

  const entity = entityResource.data ? normalizeEntity(entityResource.data) : null;
  const wallets = useMemo(() => normalizeEntityWallets(walletsResource.data), [walletsResource.data]);
  const { balances, failed, error: balanceError, retry: retryBalances } = useEntityBalances(wallets);

  const summary = useMemo(
    () => summarizeEntityBalances(wallets.map((wallet) => balances[wallet.address] ?? null)),
    [wallets, balances],
  );
  const failedCount = Object.keys(failed).length;
  const balancesFailed = wallets.filter((wallet) => failed[wallet.address]?.includes("balances")).length;
  const balancesDone = summary.loadedCount + balancesFailed;
  // Only wallets with loaded balances count toward staking progress.
  const stakingFailedCount = wallets.filter(
    (wallet) => balances[wallet.address] && failed[wallet.address]?.includes("staking"),
  ).length;

  const rows = useMemo(
    () =>
      wallets
        .map((wallet) => ({ ...wallet, balance: balances[wallet.address] ?? null }))
        .sort((left, right) => (right.balance?.totalUsd ?? -1) - (left.balance?.totalUsd ?? -1)),
    [wallets, balances],
  );

  if (entityResource.error && !entity) {
    return (
      <div className="rounded-sm border border-border bg-card p-6 text-sm text-muted-foreground">
        Failed to load this entity: {entityResource.error.message}{" "}
        <Link to="/entities" className="underline">
          Back to entities
        </Link>
      </div>
    );
  }

  if (!entity) {
    return <div className="text-sm text-muted-foreground">Loading entity…</div>;
  }

  const progress = describeNetWorthCoverage({
    walletCount: wallets.length,
    balancesDone,
    stakingLoaded: summary.stakingLoadedCount,
    stakingFailed: stakingFailedCount,
    balancesFailed,
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Link
          to="/entities"
          className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Entities
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-medium">{entity.name}</h1>
          <EntityTypeBadge type={entity.type} />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>
            {wallets.length} linked wallet{wallets.length === 1 ? "" : "s"}
          </span>
          {entity.trackFills ? <span>· Tracking fills</span> : null}
          {entity.twitterHandle && entity.twitterUrl ? (
            <a href={entity.twitterUrl} target="_blank" rel="noreferrer" className="hover:text-foreground">
              · {entity.twitterHandle}
            </a>
          ) : null}
        </div>
        {entity.description ? (
          <div className="text-sm">
            <EntityDescription text={entity.description} />
          </div>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Net worth"
          value={summary.loadedCount ? formatCurrency(summary.totalUsd) : "—"}
          detail={walletsResource.error || balanceError ? "Balances unavailable" : progress}
        />
        <StatCard
          label="Perps equity"
          value={summary.loadedCount ? formatCurrency(summary.perpsUsd) : "—"}
          detail={
            !summary.loadedCount
              ? null
              : summary.openPositions
                ? `${summary.openPositions} open position${summary.openPositions === 1 ? "" : "s"} · ${formatCurrency(summary.notionalUsd)} notional · ${formatSignedCurrency(summary.unrealizedPnlUsd)} uPnL`
                : "No open perps"
          }
        />
        <StatCard
          label="Spot"
          value={summary.loadedCount ? formatCurrency(summary.spotUsd) : "—"}
          detail="HyperCore spot balances at mid"
        />
        <StatCard
          label="Staked HYPE"
          value={summary.stakingLoadedCount ? formatCurrency(summary.stakedUsd) : "—"}
          detail={
            summary.stakingLoadedCount
              ? `${hypeAmount.format(summary.stakedHype)} HYPE across ${summary.stakingWalletCount} wallet${summary.stakingWalletCount === 1 ? "" : "s"}`
              : "Delegated, undelegated and unstaking"
          }
        />
      </div>

      {balanceError || walletsResource.error ? (
        <div className="rounded-sm border border-border bg-card p-4 text-sm text-muted-foreground">
          {balanceError ? "Could not load prices from Hyperliquid." : "Could not load linked wallets."}{" "}
          <button type="button" className="underline" onClick={balanceError ? retryBalances : walletsResource.retry}>
            Retry
          </button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-sm border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3 font-light">Wallet</th>
              <th className="px-4 py-3 font-light">Type</th>
              <th className="px-4 py-3 text-right font-light">Perps</th>
              <th className="px-4 py-3 text-right font-light">Spot</th>
              <th className="px-4 py-3 text-right font-light">Staked HYPE</th>
              <th className="px-4 py-3 text-right font-light">Total</th>
              <th className="px-4 py-3 text-right font-light">Positions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const balance = row.balance;
              const parts = failed[row.address] ?? [];
              const balanceFailed = balanceError || parts.includes("balances");
              const stakingFailed = balanceFailed || parts.includes("staking");
              const cell = (value) =>
                balance ? value : balanceFailed ? <span className="text-muted-foreground">failed</span> : <Pending />;

              return (
                <tr key={row.address} className="border-b border-border/60 last:border-b-0 hover:bg-muted/30">
                  <td className="px-4 py-3">
                    <Link
                      to={`/wallets/${row.address}`}
                      className="font-mono text-xs hover:underline"
                      title={row.address}
                    >
                      {shortAddress(row.address)}
                    </Link>
                    {row.label ? <div className="text-xs text-muted-foreground">{row.label}</div> : null}
                  </td>
                  <td className="px-4 py-3 text-xs capitalize text-muted-foreground">
                    {row.type ?? "—"}
                    {row.relation && row.relation !== "owned" ? ` · ${row.relation}` : ""}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{cell(formatCurrency(balance?.perpsUsd))}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{cell(formatCurrency(balance?.spotUsd))}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {balance && balance.stakedHype !== null ? (
                      <>
                        {formatCurrency(balance.stakedUsd)}
                        {balance.stakedHype >= MIN_DISPLAY_HYPE ? (
                          <div className="text-xs text-muted-foreground">{hypeAmount.format(balance.stakedHype)} HYPE</div>
                        ) : null}
                      </>
                    ) : stakingFailed ? (
                      <span className="text-muted-foreground">failed</span>
                    ) : (
                      <Pending />
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums">
                    {cell(formatCurrency(balance?.totalUsd))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                    {cell(balance?.openPositions ? formatCount(balance.openPositions) : "—")}
                  </td>
                </tr>
              );
            })}
            {!rows.length ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-muted-foreground">
                  {walletsResource.isLoading ? "Loading wallets…" : walletsResource.error ? "Wallets unavailable." : "This entity has no linked wallets."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Entity and wallet list from Qwantify. Balances are live from Hyperliquid: main and xyz
        (equity) perps, HyperCore spot, and staked HYPE, priced at mid. HyperEVM balances aren&apos;t
        included.
        {failedCount ? ` ${failedCount} wallet${failedCount === 1 ? "" : "s"} couldn't be loaded.` : ""}
      </p>
    </div>
  );
}
