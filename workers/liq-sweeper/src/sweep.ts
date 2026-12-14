// Core of the hl-liquidation-sweeper Worker, kept free of Worker globals beyond fetch and
// AbortSignal so it can be tested with a fake fetch and a SQLite-backed D1.
//
// Each run takes the next slice of the tracked wallet list, reads each wallet's perp positions
// from Hyperliquid's public info API and replaces that wallet's rows in D1.

import { BudgetError, createInfoClient, RateLimitedError } from "./info";
export { INFO_URL } from "./info";

export const DEFAULT_BATCH_SIZE = 175;
const DEFAULT_CONCURRENCY = 4;
const REQUEST_INTERVAL_MS = 200;
const DEFAULT_TIMEOUT_MS = 8_000;
// Stop starting new wallets after this long so a slow run cannot overlap the next cron tick.
export const DEFAULT_BUDGET_MS = 45_000;
// Rows nobody refreshed for this long (wallet dropped from the list, or failing for hours) are
// deleted when a cycle completes.
const STALE_ROW_MS = 2 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 60_000;

export interface LiquidationRow {
  coin: string;
  liquidationPx: number;
  /** Signed size in coin units; negative is a short. */
  size: number;
  positionUsd: number;
  snapshotTime: number;
}

type WalletState = {
  time?: unknown;
  assetPositions?: { position?: Record<string, unknown> }[];
};

export interface BatchSelection {
  start: number;
  addresses: string[];
}

export interface SweepOptions {
  db: D1Database;
  wallets: readonly string[];
  sampledAt?: number;
  tracked: readonly string[];
  batchSize: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  concurrency?: number;
  timeoutMs?: number;
  budgetMs?: number;
  leaseUntil?: number;
  intervalMs?: number;
  startupDelayMs?: number;
}

export interface SweepResult {
  attempted: number;
  advanced: number;
  limit: number;
  durationMs: number;
  ok: number;
  failed: number;
  rateLimited: boolean;
  requests: number;
  retryAt: number | null;
  cursorBefore: number;
  cursorAfter: number;
  wrapped: boolean;
  rowsWritten: number;
  pricesWritten: number;
  error: string | null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) {
    return null;
  }

  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Maps a clearinghouseState response to rows for tracked coins. Positions without a liquidation
 * price (null, which Hyperliquid returns for well-collateralised positions) or with a
 * non-positive one are skipped. szi keeps its sign: negative is a short.
 */
export function mapPositions(
  state: unknown,
  tracked: ReadonlySet<string>,
  fallbackTime: number,
): LiquidationRow[] {
  const response = state as WalletState | null;
  const assetPositions = response?.assetPositions;
  if (!Array.isArray(assetPositions)) {
    return [];
  }

  const snapshotTime = toFiniteNumber(response?.time) ?? fallbackTime;
  // Keyed by coin: (address, coin) is the primary key, and one duplicate would roll back the
  // whole D1 batch.
  const byCoin = new Map<string, LiquidationRow>();

  for (const entry of assetPositions) {
    const position = entry?.position;
    const coin = position?.coin;
    if (typeof coin !== "string" || !tracked.has(coin)) {
      continue;
    }

    const size = toFiniteNumber(position?.szi);
    const liquidationPx = toFiniteNumber(position?.liquidationPx);
    const positionUsd = toFiniteNumber(position?.positionValue);
    if (
      size === null ||
      size === 0 ||
      liquidationPx === null ||
      liquidationPx <= 0 ||
      positionUsd === null
    ) {
      continue;
    }

    byCoin.set(coin, {
      coin,
      liquidationPx,
      size,
      positionUsd: Math.abs(positionUsd),
      snapshotTime,
    });
  }

  return [...byCoin.values()];
}

/** Clamps a stored cursor to an index into a list of `length` wallets. */
export function normalizeCursor(raw: unknown, length: number): number {
  const cursor = Math.floor(Number(raw));
  if (!Number.isFinite(cursor) || cursor < 0 || length <= 0) {
    return 0;
  }

  return cursor % length;
}

/** The next `batchSize` wallets starting at `cursor`, wrapping around the end of the list. */
export function selectBatch(
  wallets: readonly string[],
  cursor: unknown,
  batchSize: number,
): BatchSelection {
  const length = wallets.length;
  if (length === 0) {
    return { start: 0, addresses: [] };
  }

  const start = normalizeCursor(cursor, length);
  const count = Math.min(Math.max(Math.floor(batchSize) || 1, 1), length);
  const addresses = Array.from({ length: count }, (_, offset) => wallets[(start + offset) % length]);

  return { start, addresses };
}

/** Moves the cursor forward by `advanced` wallets; `wrapped` is true when it passed the end. */
export function advanceCursor(start: number, advanced: number, length: number) {
  if (length <= 0) {
    return { cursor: 0, wrapped: false };
  }

  const total = start + advanced;
  return { cursor: total % length, wrapped: advanced > 0 && total >= length };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type WalletOutcome =
  | { status: "skipped" }
  | { status: "rate_limited" }
  | { status: "failed"; message: string }
  | { status: "ok"; rows: LiquidationRow[]; snapshotTime: number };

// An empty array is a valid closed account. A malformed response must never
// authorize deleting the wallet's previously known positions.
function readWalletSnapshot(
  state: unknown,
  tracked: ReadonlySet<string>,
  receivedAt: number,
  previousTime: number,
): WalletOutcome {
  const response = state as WalletState | null;
  if (!Array.isArray(response?.assetPositions)) {
    throw new Error("Missing clearinghouse positions");
  }
  const snapshotTime = toFiniteNumber(response.time);
  if (
    snapshotTime === null ||
    !Number.isSafeInteger(snapshotTime) ||
    snapshotTime <= 0 ||
    snapshotTime < previousTime ||
    snapshotTime > receivedAt + MAX_CLOCK_SKEW_MS
  ) {
    throw new Error("Invalid or older clearinghouse snapshot time");
  }
  for (const entry of response.assetPositions) {
    const position = entry?.position;
    if (!position || typeof position.coin !== "string" || !position.coin) {
      throw new Error("Malformed clearinghouse position");
    }
    if (!tracked.has(position.coin)) continue;
    const size = toFiniteNumber(position.szi);
    if (size === null) throw new Error("Invalid clearinghouse position size");
    if (size === 0 || position.liquidationPx === null) continue;
    if (
      toFiniteNumber(position.liquidationPx) === null ||
      toFiniteNumber(position.positionValue) === null
    ) {
      throw new Error("Incomplete clearinghouse position");
    }
  }
  return {
    status: "ok",
    rows: mapPositions(state, tracked, snapshotTime),
    snapshotTime,
  };
}

async function readSnapshotTimes(db: D1Database, raw: string | undefined, wallets: readonly string[]) {
  if (raw) {
    try {
      const times = JSON.parse(raw);
      if (Array.isArray(times) && times.length === wallets.length && times.every(Number.isSafeInteger)) {
        return times;
      }
    } catch {
      // Rebuild from the retained rows below.
    }
  }

  // A new sample can change index order. Seed only the addresses whose rows
  // remain on the map, then count flat wallets as their snapshots arrive.
  const { results } = await db.prepare(
    "SELECT address, MAX(snapshot_time) AS latest FROM liq_positions GROUP BY address",
  ).all<{ address: string; latest: number }>();
  const byWallet = new Map(results.map(({ address, latest }) => [address, latest]));
  return wallets.map((address) => byWallet.get(address) ?? 0);
}

async function readMeta(db: D1Database): Promise<Map<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM liq_meta").all<{
    key: string;
    value: string;
  }>();

  return new Map((results ?? []).map((row) => [row.key, row.value]));
}

export async function runSweep(options: SweepOptions): Promise<SweepResult> {
  const {
    db,
    wallets,
    sampledAt,
    tracked,
    batchSize,
    fetchImpl = fetch,
    now = Date.now,
    concurrency = DEFAULT_CONCURRENCY,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    budgetMs = DEFAULT_BUDGET_MS,
    intervalMs = REQUEST_INTERVAL_MS,
    startupDelayMs = 0,
  } = options;
  const startedAt = now();
  const trackedSet = new Set(tracked);
  const meta = await readMeta(db);
  const previousLimits = Number(meta.get("rate_limit_streak")) || 0;
  const resumeAt = Number(meta.get("rate_limit_until")) || 0;
  // Ease back in after throttling. The next successful run clears the streak.
  const limit = previousLimits ? Math.min(batchSize, 140) : batchSize;
  const { start, addresses } = selectBatch(wallets, meta.get("cursor"), limit);
  const deadline = startedAt + budgetMs;
  if (resumeAt >= deadline && resumeAt > startedAt) {
    // Preserve the original error, sample, cursor and coverage until we can try again.
    return {
      attempted: 0, advanced: 0, limit, durationMs: now() - startedAt,
      ok: 0, failed: 0, rateLimited: true, requests: 0, retryAt: resumeAt,
      cursorBefore: start, cursorAfter: start, wrapped: false, rowsWritten: 0, pricesWritten: 0,
      error: "Hyperliquid cooldown",
    };
  }
  // One timestamp per sample index includes wallets without an open position.
  // Reset this compact vector whenever the ordered wallet sample changes.
  const sampleChanged = sampledAt !== undefined && meta.get("sampled_at") !== String(sampledAt);
  const snapshotTimes = await readSnapshotTimes(
    db,
    sampleChanged ? undefined : meta.get("wallet_snapshot_times"),
    wallets,
  );
  const info = createInfoClient({
    fetchImpl, now, deadline, timeoutMs, previousLimits,
    firstStart: Math.max(startedAt + startupDelayMs, resumeAt),
    intervalMs: previousLimits ? Math.ceil(intervalMs * 1.25) : intervalMs,
  });
  const problems: string[] = [];
  if (wallets.length === 0) {
    problems.push("wallet list is empty");
  }

  let mids: Record<string, unknown> | null = null;
  let rateLimited = false;
  let outOfTime = false;

  try {
    const payload = await info.post({ type: "allMids" });
    if (payload && typeof payload === "object") {
      mids = payload as Record<string, unknown>;
    }
  } catch (error) {
    rateLimited = error instanceof RateLimitedError;
    outOfTime = error instanceof BudgetError;
    if (!outOfTime) problems.push(`allMids: ${errorMessage(error)}`);
  }

  const priceTime = now();
  const outcomes: WalletOutcome[] = addresses.map(() => ({ status: "skipped" }));

  if (!rateLimited && !outOfTime) {
    let nextIndex = 0;
    let stopped = false;

    const worker = async () => {
      while (!stopped) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= addresses.length) {
          return;
        }

        try {
          const state = await info.post({ type: "clearinghouseState", user: addresses[index] });
          const previousTime = snapshotTimes[(start + index) % wallets.length];
          outcomes[index] = readWalletSnapshot(state, trackedSet, now(), previousTime);
        } catch (error) {
          if (error instanceof BudgetError) {
            outOfTime = true;
            stopped = true;
          } else if (error instanceof RateLimitedError) {
            outcomes[index] = { status: "rate_limited" };
            rateLimited = true;
            stopped = true;
          } else {
            outcomes[index] = { status: "failed", message: errorMessage(error) };
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(Math.max(concurrency, 1), addresses.length) }, worker),
    );
  }

  if (outOfTime) {
    problems.push(`time budget of ${budgetMs} ms exhausted`);
  }

  // The cursor only moves over the leading run of wallets that were really handled (ok or
  // failed), so a wallet that hit 429 or was never started is picked up again next run.
  let advanced = 0;
  while (
    advanced < outcomes.length &&
    (outcomes[advanced].status === "ok" || outcomes[advanced].status === "failed")
  ) {
    advanced += 1;
  }

  const okCount = outcomes.filter((outcome) => outcome.status === "ok").length;
  const failedMessages = outcomes.flatMap((outcome) =>
    outcome.status === "failed" ? [outcome.message] : [],
  );
  if (rateLimited) {
    problems.push(`rate limited (HTTP 429) after ${advanced} of ${addresses.length} wallets`);
  }
  if (failedMessages.length > 0) {
    problems.push(`${failedMessages.length} wallet requests failed (first: ${failedMessages[0]})`);
  }

  const { cursor: cursorAfter, wrapped } = advanceCursor(start, advanced, wallets.length);
  const runAt = now();
  const error = problems.length > 0 ? problems.join("; ") : null;

  const statements: D1PreparedStatement[] = [];
  if (sampleChanged && wallets.length > 0) {
    statements.push(db.prepare(
      "DELETE FROM liq_positions WHERE address NOT IN (SELECT value FROM json_each(?1))",
    ).bind(JSON.stringify(wallets)));
  }
  const deleteWallet = db.prepare("DELETE FROM liq_positions WHERE address = ?1");
  const insertRow = db.prepare(
    "INSERT INTO liq_positions (address, coin, liquidation_px, size, position_usd, snapshot_time) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
  );
  let rowsWritten = 0;

  // Wallets that errored are left out, so they keep their previous rows.
  outcomes.forEach((outcome, index) => {
    if (outcome.status !== "ok") {
      return;
    }

    snapshotTimes[(start + index) % wallets.length] = outcome.snapshotTime;
    statements.push(deleteWallet.bind(addresses[index]));
    for (const row of outcome.rows) {
      statements.push(
        insertRow.bind(
          addresses[index],
          row.coin,
          row.liquidationPx,
          row.size,
          row.positionUsd,
          row.snapshotTime,
        ),
      );
      rowsWritten += 1;
    }
  });

  let pricesWritten = 0;
  if (mids) {
    const upsertPrice = db.prepare(
      "INSERT INTO liq_prices (coin, mid, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(coin) DO UPDATE SET mid = excluded.mid, updated_at = excluded.updated_at",
    );

    for (const coin of trackedSet) {
      const mid = toFiniteNumber(mids[coin]);
      if (mid !== null && mid > 0) {
        statements.push(upsertPrice.bind(coin, mid, priceTime));
        pricesWritten += 1;
      }
    }
  }

  if (wrapped) {
    statements.push(
      db.prepare("DELETE FROM liq_positions WHERE snapshot_time < ?1").bind(runAt - STALE_ROW_MS),
    );
  }

  const upsertMeta = db.prepare(
    "INSERT INTO liq_meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const retryAt = info.retryAt || null;
  const stats = {
    attempted: info.walletsAttempted, advanced, ok: okCount, failed: failedMessages.length, rateLimited,
    requests: info.requests, retryAt, durationMs: runAt - startedAt, limit,
  };
  const metaValues: [string, string][] = [
    ["cursor", String(cursorAfter)],
    ["last_run_at", String(runAt)],
    ["wallets_total", String(wallets.length)],
    ["wallet_snapshot_times", JSON.stringify(snapshotTimes)],
    ["last_error", error ?? ""],
    ["last_run_stats", JSON.stringify(stats)],
    ["rate_limit_until", String(retryAt ?? 0)],
    ["rate_limit_streak", String(rateLimited ? previousLimits + 1 : error ? previousLimits : 0)],
  ];
  if (sampledAt !== undefined) {
    metaValues.push(["sampled_at", String(sampledAt)]);
  }
  if (wrapped) {
    metaValues.push(["last_full_cycle_at", String(runAt)]);
  }
  for (const [key, value] of metaValues) {
    statements.push(upsertMeta.bind(key, value));
  }

  // Discard a stalled invocation before it can overwrite a newer sweep.
  if (options.leaseUntil !== undefined && now() >= options.leaseUntil) {
    throw new Error("Liquidation sweep lease expired before saving");
  }
  // One batch is one transaction: readers see the old rows or the new ones, never a mix.
  await db.batch(statements);

  return {
    ...stats,
    cursorBefore: start,
    cursorAfter,
    wrapped,
    rowsWritten,
    pricesWritten,
    error,
  };
}
