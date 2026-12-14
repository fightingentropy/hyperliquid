export const INFO_URL = "https://api.hyperliquid.xyz/info";

export class RateLimitedError extends Error {}
export class BudgetError extends Error {}

class InfoRequestError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

interface InfoOptions {
  fetchImpl: typeof fetch;
  now: () => number;
  deadline: number;
  timeoutMs: number;
  firstStart: number;
  intervalMs: number;
  previousLimits: number;
}

function resumeTime(header: string | null, now: number, previousLimits: number) {
  const value = header?.trim();
  if (value) {
    const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
    if (Number.isSafeInteger(time) && time > now) return time;
  }
  // No usable Retry-After. A single 429 normally clears by the next cron tick.
  return now + 30_000 * 2 ** Math.min(previousLimits, 3);
}

export function createInfoClient(options: InfoOptions) {
  const { fetchImpl, now, deadline, timeoutMs, intervalMs, previousLimits } = options;
  let nextStart = options.firstStart;
  let queue = Promise.resolve();
  let retryAt = 0;
  let requests = 0;
  let walletsAttempted = 0;

  // Serialize starts only. Slow responses can overlap, but allMids, wallet reads
  // and retries share a single clock. Never catch up with a burst after a delay.
  async function start() {
    if (retryAt) throw new RateLimitedError("HTTP 429 from Hyperliquid");
    if (nextStart >= deadline) throw new BudgetError();
    const waitMs = nextStart - now();
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    if (retryAt) throw new RateLimitedError("HTTP 429 from Hyperliquid");
    const time = now();
    if (time >= deadline) throw new BudgetError();
    nextStart = time + intervalMs;
  }

  async function post(body: Record<string, unknown>): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      // A rejected gate stops both queued and future requests for this sweep.
      queue = queue.then(start);
      await queue;
      const remainingMs = deadline - now();
      if (remainingMs <= 0) throw new BudgetError();
      requests++;
      if (attempt === 0 && body.type === "clearinghouseState") walletsAttempted++;
      try {
        const response = await fetchImpl(INFO_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.min(timeoutMs, remainingMs)),
        });

        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          if (response.status === 429) {
            const until = resumeTime(response.headers.get("Retry-After"), now(), previousLimits);
            retryAt = Math.max(retryAt, until);
            throw new RateLimitedError("HTTP 429 from Hyperliquid");
          }
          throw new InfoRequestError(`HTTP ${response.status} from Hyperliquid`, response.status >= 500);
        }
        return await response.json();
      } catch (error) {
        if (error instanceof RateLimitedError) throw error;
        if (now() >= deadline) throw new BudgetError();
        if (attempt > 0 || (error instanceof InfoRequestError && !error.retryable)) throw error;
      }
    }
  }

  return {
    post,
    get retryAt() { return retryAt; },
    get requests() { return requests; },
    get walletsAttempted() { return walletsAttempted; },
  };
}
