import { DAY, HYPE_LAUNCH } from "../lib/assistanceFund.js";

const OVERVIEW_URL = "https://api.strata-terminal.com/api/buybacks/overview";
const CACHE_SECONDS = 600;

function completedDays(payload) {
  const daily = payload.tokens.find((token) => token.id === "hype")?.daily;
  if (!Array.isArray(daily)) throw new Error("Missing HYPE history.");

  // Strata publishes a zero placeholder for its current day. A cached response
  // can straddle midnight, so use the snapshot's date as well as today's.
  const today = Math.floor(Date.now() / DAY) * DAY;
  const snapshot = Date.parse(payload.refreshed_at);
  const end = Number.isFinite(snapshot) ? Math.min(today, Math.floor(snapshot / DAY) * DAY) : today;
  const seen = new Set();
  const rows = [];
  for (const { day, native: size, usd } of daily) {
    const time = Date.parse(day);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day ||
        time < HYPE_LAUNCH || time > today || seen.has(time)) {
      throw new Error("Invalid HYPE history date.");
    }
    seen.add(time);
    if (time >= end) continue;
    if (!Number.isFinite(size) || !Number.isFinite(usd) || size < 0 || usd < 0 || (size === 0) !== (usd === 0)) {
      throw new Error("Invalid HYPE history amount.");
    }
    rows.push({ time, size, usd });
  }
  if (!rows.length) throw new Error("Empty HYPE history.");
  return rows.sort((a, b) => a.time - b.time);
}

export async function handleFundHistoryRequest(request) {
  const respond = (body, status, headers = {}) => new Response(
    request.method === "HEAD" ? null : JSON.stringify(body),
    {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": status === 200 ? `public, max-age=${CACHE_SECONDS}` : "no-store",
        ...headers,
      },
    },
  );
  if (request.method !== "GET" && request.method !== "HEAD") {
    return respond({ message: "Method not allowed." }, 405, { Allow: "GET, HEAD" });
  }
  try {
    const upstream = await fetch(OVERVIEW_URL, {
      // With our Workers compatibility date only "manual" can reject
      // redirects without following them. The ok check below excludes 3xx.
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": CACHE_SECONDS, "300-599": -1 } },
    });
    if (upstream.ok) return respond(completedDays(await upstream.json()), 200);
  } catch {
    // Do not pass upstream errors or malformed history to the browser.
  }
  return respond({ message: "Assistance Fund history unavailable." }, 502);
}
