import { HYPERLIQUID_LIQUIDATION_SYMBOLS } from "../../../src/lib/liquidationSymbols.js";
import { DEFAULT_BATCH_SIZE, DEFAULT_BUDGET_MS, runSweep } from "./sweep";
import walletList from "./wallets.json";

interface SweeperEnv {
  DB: D1Database;
  BATCH_SIZE?: string;
}

function parseBatchSize(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return parsed > 0 ? Math.min(parsed, DEFAULT_BATCH_SIZE) : DEFAULT_BATCH_SIZE;
}

export default {
  async scheduled({ scheduledTime }, env) {
    // Deduplicate the scheduled event even after the lease expires. Anchor the
    // request budget to delivery, since cron events may arrive late in the minute.
    const startedAt = Date.now();
    if (startedAt - scheduledTime >= 60_000) return;
    const leaseUntil = startedAt + DEFAULT_BUDGET_MS + 5_000;
    const claimed = await env.DB.prepare(
      `INSERT INTO liq_meta (key, value) VALUES ('sweep_lease', ?1)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value
       WHERE json_extract(liq_meta.value, '$.scheduledTime') < ?2
         AND json_extract(liq_meta.value, '$.leaseUntil') <= ?3
       RETURNING value`,
    ).bind(JSON.stringify({ scheduledTime, leaseUntil }), scheduledTime, startedAt).first();
    const budgetMs = DEFAULT_BUDGET_MS - (Date.now() - startedAt);
    if (!claimed || budgetMs <= 0) return;

    const result = await runSweep({
      db: env.DB,
      wallets: walletList.addresses,
      sampledAt: Date.parse(walletList.generatedAt),
      tracked: HYPERLIQUID_LIQUIDATION_SYMBOLS,
      batchSize: parseBatchSize(env.BATCH_SIZE),
      startupDelayMs: 2_000 + Math.floor(Math.random() * 3_000),
      budgetMs,
      leaseUntil,
    });

    console.log(JSON.stringify({ message: "liquidation sweep", ...result }));
  },
} satisfies ExportedHandler<SweeperEnv>;
