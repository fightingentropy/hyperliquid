import { isTrackedLiquidationSymbol } from "../lib/liquidationSymbols.js";

// Read side of the liquidation map: serves what workers/liq-sweeper wrote to D1.
// Allow a normal six-minute pass plus headroom for slower or missed batches.
// This check is independent of the sweeper's periodic database cleanup.
const POSITION_WINDOW_MINUTES = 10;

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(body, status, headers = {}, method = "GET") {
  return new Response(method === "HEAD" ? null : JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

function errorResponse(code, message, status, headers = {}, method = "GET") {
  return jsonResponse({ code, message }, status, { "Cache-Control": "no-store", ...headers }, method);
}

function toNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function decodeCoin(rawCoin) {
  const value = Array.isArray(rawCoin) ? rawCoin[0] : rawCoin;
  if (typeof value !== "string") {
    return "";
  }

  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

export async function handleLiquidationRequest(request, { coin: rawCoin, db, now = Date.now }) {
  const method = request.method;

  if (method !== "GET" && method !== "HEAD") {
    return errorResponse("method_not_allowed", "Method not allowed.", 405, { Allow: "GET, HEAD" });
  }

  const coin = decodeCoin(rawCoin);
  if (!isTrackedLiquidationSymbol(coin)) {
    return errorResponse("unknown_coin", "Unknown liquidation-map coin.", 404, {}, method);
  }

  const unavailable = () =>
    errorResponse(
      "liquidations_unavailable",
      `Liquidation data for ${coin} is temporarily unavailable. Try again in a few minutes.`,
      503,
      { "Retry-After": "60" },
      method,
    );

  if (!db) {
    return unavailable();
  }

  const cutoff = now() - POSITION_WINDOW_MINUTES * 60_000;
  let results;
  try {
    results = await db.batch([
      db.prepare("SELECT mid, updated_at FROM liq_prices WHERE coin = ?1").bind(coin),
      db
        .prepare(
          "SELECT liquidation_px, size, position_usd, snapshot_time FROM liq_positions WHERE coin = ?1 AND snapshot_time >= ?2 ORDER BY liquidation_px ASC",
        )
        .bind(coin, cutoff),
      db.prepare(
        "SELECT key, value FROM liq_meta WHERE key IN ('wallets_total', 'last_full_cycle_at', 'sampled_at', 'last_error')",
      ),
      db.prepare(
        `SELECT (SELECT COUNT(*) FROM json_each(liq_meta.value) WHERE value >= ?1) AS checked
         FROM liq_meta WHERE key = 'wallet_snapshot_times' AND json_valid(value)`,
      ).bind(cutoff),
    ]);
  } catch {
    // Most likely migration 0002 has not been applied to this database yet.
    return unavailable();
  }

  const price = results[0]?.results?.[0];
  const mid = toNumber(price?.mid);
  if (mid === null) {
    return unavailable();
  }

  const meta = new Map((results[2]?.results ?? []).map((row) => [row.key, row.value]));
  const rows = (results[1]?.results ?? []).map((row) => ({
    liquidationPrice: Number(row.liquidation_px),
    size: Number(row.size),
    positionUsd: Number(row.position_usd),
    updateTime: Number(row.snapshot_time),
  }));

  return jsonResponse(
    {
      symbol: coin,
      price: mid,
      rows,
      asOf: toNumber(price.updated_at),
      source: "Hyperliquid",
      walletsTracked: toNumber(meta.get("wallets_total")),
      walletsChecked: toNumber(results[3]?.results?.[0]?.checked),
      positionWindowMinutes: POSITION_WINDOW_MINUTES,
      sampledAt: toNumber(meta.get("sampled_at")),
      sweepDelayed: Boolean(meta.get("last_error")),
      lastFullCycleAt: toNumber(meta.get("last_full_cycle_at")),
    },
    200,
    { "Cache-Control": "public, max-age=60" },
    method,
  );
}
