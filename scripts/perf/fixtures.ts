// Deterministic synthetic answers for every API the dashboard calls, sized like
// the live feeds. Nothing here comes from a real account: every number is drawn
// from a seeded generator, and the clock is fixed at START so that each run and
// each build sees exactly the same data.
export const START = Date.UTC(2026, 11, 21, 10, 15);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const FILLS_PER_PAGE = 2000;
const FLOW_WINDOWS: Record<string, number> = { "1h": 1, "4h": 4, "24h": 24, "7d": 168, "30d": 720 };

const CRYPTO = `BTC ETH SOL HYPE XRP DOGE FARTCOIN PEPE SUI ENA LINK AAVE ADA AVAX BNB LTC PENGU PNUT WIF BONK
  NEAR TAO ONDO UNI CRV TIA ARB OP APT SEI INJ JUP LDO DOT ATOM FIL XLM TRX TON BCH ZEC XMR KAS HBAR ALGO
  STX RUNE GMX DYDX SNX SUSHI COMP MKR ENS EIGEN ZRO ZK STRK W PYTH JTO RENDER FET WLD VIRTUAL AI16Z GOAT
  MOODENG POPCAT NEIRO TURBO ORDI SAND GALA AXS IMX APE BLUR YGG CHZ GAS ME MOVE BERA S POL MORPHO LIT AERO
  ASTER kPEPE TRUMP PURR KAITO`.trim().split(/\s+/);
const STOCKS = `SP500 XYZ100 NVDA TSLA GOOGL AMZN META AAPL MSFT HOOD MU HIMS LLY AMD COIN MSTR NFLX PLTR
  SPCX SNDK SKHX LITE`.trim().split(/\s+/);
const DEXES = ["", "xyz", "flx", "vntl", "hyna", "km"];
const SPOT_TOKENS = ["USDC", "PURR", "HYPE", ...CRYPTO.filter((name) => !["HYPE", "PURR"].includes(name)), "KNTQ"];

type Random = () => number;
export type InfoRequest = {
  type: string;
  dex?: string;
  user?: string;
  req?: { coin: string; startTime: number };
  startTime?: number;
  endTime?: number;
};

function hash(text: string) {
  let value = 2166136261;
  for (const char of text) {
    value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  }
  return value >>> 0;
}

// mulberry32, seeded by name so one fixture never shifts another.
function random(seed: string) {
  let state = hash(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const list = <T>(length: number, make: (index: number) => T) => Array.from({ length }, (_, index) => make(index));
const hex = (next: Random, length: number) => `0x${list(length, () => Math.floor(next() * 16).toString(16)).join("")}`;
const pick = <T>(next: Random, items: T[]) => items[Math.floor(next() * items.length)];
// Heavy-tailed sizes: many small, a few very large.
const skewed = (next: Random, scale: number) => scale * Math.exp((next() - 0.5) * 6);

function universe(dex: string) {
  if (!dex) {
    return [...CRYPTO, ...list(230 - CRYPTO.length, (index) => `AST${index}`)];
  }
  return (dex === "xyz" ? STOCKS : list(12, (index) => `MKT${index}`)).map((name) => `${dex}:${name}`);
}

function priceOf(coin: string) {
  const known: Record<string, number> = { BTC: 98_000, ETH: 3_400, SOL: 190, HYPE: 32, "xyz:SP500": 6_900, "xyz:XYZ100": 25_400 };
  return known[coin] ?? skewed(random(`price:${coin}`), 4);
}

function context(coin: string, rank: number) {
  const next = random(`context:${coin}`);
  const price = priceOf(coin);
  return {
    funding: ((next() - 0.4) * 5e-5).toFixed(10),
    openInterest: ((2e9 / (rank + 1) ** 1.3 / price) * (0.5 + next())).toFixed(2),
    prevDayPx: (price * (0.95 + next() * 0.1)).toPrecision(6),
    dayNtlVlm: ((6e9 / (rank + 1) ** 1.4) * (0.5 + next())).toFixed(2),
    premium: "0.0001",
    oraclePx: price.toPrecision(6),
    markPx: price.toPrecision(6),
    midPx: price.toPrecision(6),
    impactPxs: [price.toPrecision(6), price.toPrecision(6)],
    dayBaseVlm: "1000000.0",
  };
}

function metaAndAssetCtxs({ dex = "" }: InfoRequest) {
  const names = universe(dex);
  return [
    { universe: names.map((name) => ({ szDecimals: 2, name, maxLeverage: 20, marginTableId: 20 })), marginTables: [] },
    names.map(context),
  ];
}

function spotMetaAndAssetCtxs() {
  const tokens = [...SPOT_TOKENS, ...list(450 - SPOT_TOKENS.length, (index) => `SPOT${index}`)].map((name, index) => ({
    name, index, szDecimals: 2, weiDecimals: 8, tokenId: hex(random(`token:${name}`), 32), isCanonical: false,
  }));
  const pairs = tokens.slice(1, 301).map((token, index) => ({
    tokens: [token.index, 0], name: index === 0 ? "PURR/USDC" : `@${index}`, index, isCanonical: index === 0,
  }));
  return [
    { universe: pairs, tokens },
    pairs.map((pair, index) => ({ ...context(tokens[pair.tokens[0]].name, index + 5), coin: pair.name, circulatingSupply: "1000000" })),
  ] as const;
}

function candleSnapshot({ req }: InfoRequest) {
  if (!req) return undefined;
  const { coin, startTime } = req;
  const next = random(`candles:${coin}`);
  const base = priceOf(coin);
  const candles = [];
  let price = base * (0.9 + next() * 0.2);
  for (let time = Math.ceil(startTime / HOUR) * HOUR; time <= START; time += HOUR) {
    price *= 1 + (next() - 0.5) * 0.02;
    const text = price.toPrecision(6);
    candles.push({ t: time, T: time + HOUR - 1, s: coin, i: "1h", o: text, c: text, h: text, l: text, v: "12345.6", n: 4321 });
  }
  return candles;
}

function clearinghouseState({ user, dex = "" }: InfoRequest) {
  const next = random(`positions:${user}:${dex}`);
  const coins = universe(dex).slice(0, dex ? 5 : 30).filter(() => next() < 0.7);
  const assetPositions = coins.map((coin) => {
    const price = priceOf(coin);
    const value = skewed(next, 400_000);
    const size = ((next() < 0.55 ? 1 : -1) * value) / price;
    return {
      type: "oneWay",
      position: {
        coin, szi: size.toFixed(4), leverage: { type: "cross", value: 10 }, entryPx: (price * (0.9 + next() * 0.2)).toPrecision(6),
        positionValue: value.toFixed(2), unrealizedPnl: ((next() - 0.45) * value * 0.2).toFixed(2), returnOnEquity: (next() - 0.4).toFixed(4),
        liquidationPx: next() < 0.2 ? null : (price * (size > 0 ? 0.7 : 1.4)).toPrecision(6), marginUsed: (value / 10).toFixed(2),
        maxLeverage: 20, cumFunding: { allTime: "100", sinceOpen: ((next() - 0.5) * 900).toFixed(2), sinceChange: "1" },
      },
    };
  });
  const notional = assetPositions.reduce((sum, item) => sum + Number(item.position.positionValue), 0);
  const margin = { accountValue: (notional / 4).toFixed(2), totalNtlPos: notional.toFixed(2), totalRawUsd: "0", totalMarginUsed: (notional / 10).toFixed(2) };
  return { marginSummary: margin, crossMarginSummary: margin, withdrawable: (notional / 8).toFixed(2), assetPositions, time: START };
}

function fill(next: Random, user: string, index: number, time: number) {
  const coin = CRYPTO[Math.floor(next() ** 2 * 30)];
  const price = priceOf(coin) * (0.97 + next() * 0.06);
  const closing = next() < 0.45;
  return {
    coin, px: price.toPrecision(6), sz: (skewed(next, 4_000) / price).toPrecision(5), side: next() < 0.5 ? "B" : "A", time,
    startPosition: "0.0", dir: `${closing ? "Close" : "Open"} ${next() < 0.6 ? "Long" : "Short"}`,
    closedPnl: closing ? ((next() - 0.45) * 900).toFixed(4) : "0.0", hash: hex(next, 64), oid: 1e9 + index, crossed: next() < 0.5,
    fee: skewed(next, 1.5).toFixed(6), tid: hash(`${user}:${index}`) * 4096 + index, feeToken: "USDC", twapId: null,
  };
}

// 9,000 fills spread over three weeks: a busy but not market-making wallet.
const fillsByUser = new Map<string, ReturnType<typeof fill>[]>();
function allFills(user = "") {
  if (!fillsByUser.has(user)) {
    const next = random(`fills:${user}`);
    const count = 9_000;
    fillsByUser.set(user, list(count, (index) => fill(next, user, index, Math.floor(START - 21 * DAY * (1 - index / count) - next() * MINUTE))).sort((a, b) => a.time - b.time));
  }
  return fillsByUser.get(user)!;
}

function portfolio({ user }: InfoRequest) {
  const next = random(`portfolio:${user}`);
  const spans = { day: 1, week: 7, month: 30, allTime: 400 };
  return ["", "perp"].flatMap((scope) => Object.entries(spans).map(([name, days]) => {
    let value = 4e6;
    let pnl = 0;
    const times = list(180, (index) => START - days * DAY * (1 - index / 179));
    const history = times.map((time) => {
      const change = (next() - 0.47) * 60_000;
      value += change;
      pnl += change;
      return [Math.round(time), value.toFixed(2), pnl.toFixed(2)];
    });
    return [scope ? `perp${name[0].toUpperCase()}${name.slice(1)}` : name, {
      accountValueHistory: history.map(([time, account]) => [time, account]),
      pnlHistory: history.map(([time, , profit]) => [time, profit]),
      vlm: "123456789.0",
    }];
  }));
}

const wallet = (seed: string | number) => hex(random(`wallet:${seed}`), 40);

const info: Record<string, (request: InfoRequest) => unknown> = {
  metaAndAssetCtxs,
  spotMetaAndAssetCtxs,
  candleSnapshot,
  clearinghouseState,
  portfolio,
  perpDexs: () => [null, ...DEXES.slice(1).map((name) => ({ name, fullName: name, deployer: wallet(name) }))],
  allMids: () => Object.fromEntries([...universe("").map((coin) => [coin, priceOf(coin).toPrecision(6)]), ...list(300, (index) => [`@${index}`, "1.5"])]),
  spotClearinghouseState: ({ user }) => {
    const next = random(`spot:${user}`);
    return { balances: ["USDC", "HYPE", "PURR", ...CRYPTO.slice(0, 12)].map((coin, token) => {
      const value = skewed(next, 90_000);
      return { coin, token, total: (value / (coin === "USDC" ? 1 : priceOf(coin))).toFixed(4), hold: "0.0", entryNtl: (value * 0.9).toFixed(2) };
    }) };
  },
  subAccounts: () => null,
  delegatorSummary: () => ({ delegated: "120000.0", undelegated: "350.0", totalPendingWithdrawal: "4200.0", nPendingWithdrawals: 2 }),
  openOrders: ({ user, dex = "" }) => {
    const next = random(`orders:${user}:${dex}`);
    return list(dex ? 4 : 60, (index) => {
      const coin = pick(next, universe(dex).slice(0, 15));
      return { coin, side: next() < 0.5 ? "B" : "A", limitPx: (priceOf(coin) * (0.9 + next() * 0.2)).toPrecision(6), sz: (skewed(next, 9_000) / priceOf(coin)).toPrecision(5), oid: index, timestamp: START - index * MINUTE, origSz: "1.0" };
    });
  },
  userFills: ({ user }) => allFills(user).slice(-FILLS_PER_PAGE).reverse(),
  userFillsByTime: ({ user, startTime = 0, endTime = Infinity }) =>
    allFills(user).filter((item) => item.time >= startTime && item.time <= endTime).slice(0, FILLS_PER_PAGE),
  userTwapSliceFills: ({ user }) => {
    const next = random(`slices:${user}`);
    return list(600, (index) => ({ twapId: 100 + (index % 12), fill: { ...fill(next, `${user}:twap`, index, START - index * 9 * MINUTE), twapId: 100 + (index % 12) } }));
  },
  twapHistory: ({ user }) => {
    const next = random(`twaps:${user}`);
    return list(80, (index) => {
      const coin = pick(next, CRYPTO.slice(0, 15));
      const size = skewed(next, 90_000) / priceOf(coin);
      const time = START - index * 5 * HOUR;
      return { time: Math.floor(time / 1000), twapId: 100 + index, status: { status: index < 3 ? "activated" : "finished" }, state: {
        coin, user, side: next() < 0.5 ? "B" : "A", sz: size.toFixed(3), executedSz: (size * 0.98).toFixed(3), executedNtl: (size * priceOf(coin)).toFixed(2), minutes: 60, reduceOnly: false, randomize: true, timestamp: time } };
    });
  },
  userNonFundingLedgerUpdates: ({ user, startTime = 0 }) => {
    const next = random(`ledger:${user}`);
    return list(150, (index) => {
      const amount = skewed(next, 40_000).toFixed(2);
      const kind = next();
      return { time: START - index * 3 * HOUR, hash: hex(next, 64), delta:
        kind < 0.3 ? { type: "deposit", usdc: amount }
          : kind < 0.5 ? { type: "withdraw", usdc: amount, nonce: index, fee: "1.0" }
            : { type: "spotTransfer", token: "HYPE", amount: (Number(amount) / 32).toFixed(2), usdcValue: amount, user: kind < 0.75 ? user : wallet(index % 9), destination: kind < 0.75 ? wallet(index % 9) : user, fee: "0" } };
    }).filter((entry) => entry.time >= startTime);
  },
  validatorSummaries: () => list(25, (index) => ({ validator: wallet(`validator:${index}`), name: `Validator ${index + 1}`, stake: 1e15, isActive: true })),
};

// The rolling TWAP window. `elapsed` is the page's age, so orders keep starting
// and ending while a page is open, as they do on the live feed.
const twapFeed = (() => {
  const next = random("twap-feed");
  const spans = [5, 15, 30, 60, 120, 240, 720, 1440];
  return list(2_600, () => {
    const start = START - Math.floor(next() ** 2 * DAY) + 2 * MINUTE;
    const kind = next();
    const spot = kind > 0.62 && kind <= 0.85;
    const index = spot ? Math.floor(next() ** 2 * 60) : Math.floor(next() ** 2 * 90);
    const market = kind <= 0.62 ? index : spot ? 10_000 + index : 110_000 + (index % STOCKS.length);
    const coin = kind <= 0.62 ? CRYPTO[index] : spot ? SPOT_TOKENS[index + 1] : `xyz:${STOCKS[index % STOCKS.length]}`;
    return {
      time: start, user: hex(next, 40), hash: hex(next, 64), block: 7e8 + index, error: null,
      action: { type: "twapOrder", twap: { a: market, b: next() < 0.52, s: (skewed(next, 60_000) / priceOf(coin)).toPrecision(6), r: false, m: pick(next, spans), t: true } },
      ...(next() < 0.18 ? { ended: next() < 0.9 ? true : "error" } : {}),
    };
  }).sort((left, right) => right.time - left.time);
})();

function flowSummary(market: string | null, window: string | null) {
  const next = random(`flow:${market}`);
  const hourly = list(720, (index) => {
    const buyUsd = skewed(next, 6e6);
    const sellUsd = skewed(next, 6e6);
    return { hourStart: new Date(Math.floor(START / HOUR) * HOUR - (719 - index) * HOUR).toISOString(), buyUsd, sellUsd, netUsd: buyUsd - sellUsd };
  });
  const deltas = Object.fromEntries(Object.entries(FLOW_WINDOWS).map(([name, hours]) => {
    const total = { buyUsd: 0, sellUsd: 0, netUsd: 0 };
    hourly.slice(-hours).forEach((point) => (Object.keys(total) as (keyof typeof total)[]).forEach((key) => { total[key] += point[key]; }));
    return [name, total];
  }));
  return { marketId: market, hourly: hourly.slice(-FLOW_WINDOWS[window ?? ""]), deltas };
}

function flowBatch(query: URLSearchParams) {
  const [market, chart, span, limit] = [query.get("marketId"), query.get("chartWindow"), query.get("participantsWindow"), Number(query.get("limit"))];
  const labels: Record<string, { name: string }> = {};
  const top = (kind: string, sign: number) => {
    const next = random(`top:${market}:${span}:${kind}`);
    const rows = list(limit, (index) => {
      const totalUsd = (4e7 / (index + 1)) * (0.8 + next() * 0.2);
      const netUsd = sign * totalUsd * (next() < 0.5 ? 1 : next());
      const address = hex(next, 40);
      if (next() < 0.35) {
        labels[address] = { name: `Desk ${kind} ${index + 1}` };
      }
      return { wallet: address, netUsd, totalUsd, netSize: netUsd / priceOf("HYPE"), tradeCount: Math.floor(next() * 9_000) + 1 };
    });
    return { top: rows };
  };
  return { summary: flowSummary(market, chart), topBuys: top("buyer", 1), topSells: top("seller", -1), topVolume: top("trader", 1), labels };
}

function teamMonth(id: string) {
  const next = random(`team:${id}`);
  const wallets = list(90, (index) => {
    const received = Math.floor(skewed(next, 20_000));
    const shares = [next(), next(), next(), next()].map((share) => (share < 0.45 ? 0 : share));
    const total = shares.reduce((sum, share) => sum + share, 0) || 1;
    const [spot, staked, sent, sold] = total === 1 ? [received, 0, 0, 0] : shares.map((share) => (received * share) / total);
    return { wallet: { id: `${id}-${index}`, address: wallet(`team:${index}`), globalLabel: null }, memberLabel: index % 4 ? null : `Member ${index}`,
      receivedFromHyperLabs: `${received}`, sentOutTotal: `${sent}`, sentOutUsd: `${sent * 30}`, soldToken: `${sold}`, soldUsd: "0",
      currentBalance: `${spot}`, currentStakedBalance: `${staked}`, currentTotalBalance: `${spot + staked}`, currentUsdValue: "0" };
  });
  const sum = (key: keyof (typeof wallets)[number]) => `${wallets.reduce((total, row) => total + Number(row[key]), 0)}`;
  return { wallets, totals: { distributedFromHyperLabs: sum("receivedFromHyperLabs"), currentSpotBalance: sum("currentBalance"), currentStakedBalance: sum("currentStakedBalance"), sentOutTotal: sum("sentOutTotal"), sentOutUsd: sum("sentOutUsd"), soldToken: sum("soldToken") } };
}

const teamMonths = () => list(12, (index) => {
  const startAt = new Date(Date.UTC(2026, index, 6));
  return { id: `m${index}`, label: startAt.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), startAt: startAt.toISOString(), endAt: new Date(Date.UTC(2026, index + 1, 6)).toISOString(), walletCount: 90 };
});

function teamOverview() {
  const all = teamMonth("all");
  return { months: teamMonths().map((month) => ({ ...month, ...teamMonth(month.id).totals })), totals: all.totals, wallets: all.wallets, walletCount: 90,
    tokenMidPriceUsd: "32", tokenMidPriceUpdatedAt: new Date(START).toISOString(), lastSyncedAt: new Date(START).toISOString() };
}

const hypurrscan: Record<string, (elapsed: number) => unknown> = {
  "/feesRecent": () => list(576, (index) => ({ time: Math.floor(START / 1000) - (575 - index) * 300, total_fees: 9e14 + index * 8e9 + (index % 7) * 1e9, total_spot_fees: 1e12 })),
  "/twap/*": (elapsed) => twapFeed.filter((entry) => entry.time <= START + elapsed),
  "/globalAliases": () => Object.fromEntries(list(3_000, (index) => [wallet(`alias:${index}`), `Alias ${index}`])),
  "/unstakingQueue": () => {
    const next = random("unstaking");
    return list(6_000, () => ({ time: Math.floor(START + (next() * 2 - 1) * 7 * DAY), user: wallet(`alias:${Math.floor(next() * 5_000)}`), wei: Math.floor(skewed(next, 400) * 1e8) }));
  },
};

function sameOrigin(path: string, query: URLSearchParams) {
  const entities = () => list(40, (index) => ({ id: `e${index}`, name: `Entity ${index}`, entityType: index % 3 ? "person" : "organization", description: `Synthetic entity number ${index}.`, twitterHandle: null, isActive: true, trackingConfig: { trackFills: index % 2 === 0 } }));
  const [, section, name, extra] = path.split("/").slice(1);
  if (path === "/api/analytics/market-flow/batch") {
    return flowBatch(query);
  }
  if (path === "/api/analytics/market-flow/summaries") {
    return { summaries: Object.fromEntries((query.get("marketIds")?.split(",") ?? []).map((id) => [id, flowSummary(id, query.get("window"))])) };
  }
  if (section === "liquidations" || path.startsWith("/api/liquidations/")) {
    const coin = decodeURIComponent(path.split("/").pop() ?? "");
    const next = random(`liquidations:${coin}`);
    const refresh = query.get("refresh");
    const drift = random(`refresh:${refresh}`);
    const price = priceOf(coin);
    return { symbol: coin, price, asOf: START, source: "Synthetic", walletsTracked: 9_000, walletsChecked: 8_700, positionWindowMinutes: 10, sampledAt: START, sweepDelayed: false, lastFullCycleAt: START,
      rows: list(1_500, () => {
        const positionUsd = skewed(next, 200_000) * (refresh ? 0.9 + drift() * 0.2 : 1);
        return { liquidationPrice: price * (0.4 + next() * 1.2), size: ((next() < 0.5 ? 1 : -1) * positionUsd) / price, positionUsd, updateTime: START - Math.floor(next() * 6 * MINUTE) };
      }) };
  }
  switch (path) {
    case "/api/entities": return entities();
    case "/api/team-wallets/overview": return teamOverview();
    case "/api/team-wallets/months": return teamMonths();
    case "/api/wallets/resolve": return { id: "w1", address: query.get("address"), label: null };
    case "/api/markets/spot-symbol-maps": return { indexByToken: Object.fromEntries(spotMetaAndAssetCtxs()[0].tokens.map((token) => [token.name, token.index])) };
    case "/api/markets/genesis-info": {
      const next = random("genesis");
      return { genesis: { userBalances: list(9_000, (index) => [wallet(`genesis:${index}`), skewed(next, 900).toFixed(4)]) } };
    }
  }
  if (path.startsWith("/api/team-wallets/months/")) {
    const id = path.split("/").pop() ?? "";
    return { ...teamMonths().find((month) => month.id === id), ...teamMonth(id) };
  }
  if (path.endsWith("/distribution")) {
    const next = random("holders");
    return { balances: list(12_000, () => skewed(next, 700)) };
  }
  if (path.endsWith("/notional-deltas")) {
    const next = random("deltas");
    return { deltas: CRYPTO.slice(0, 20).map((symbol) => ({ symbol, deltas: Object.fromEntries(["1h", "4h", "12h", "1d", "7d"].map((span) => [span, (next() - 0.5) * 2e6])) })) };
  }
  if (section === "entities") {
    return extra === "wallets"
      ? list(6, (index) => ({ relationType: "owner", wallet: { address: wallet(`${name}:${index}`), type: "EOA", globalLabel: `Wallet ${index}` } }))
      : entities().find((entity) => entity.id === name);
  }
  return undefined;
}

// `source` is "hyperliquid", "hypurrscan" or "" for the site's own /api.
// Returns undefined for anything without a fixture, which the server turns into
// a 404 so a missing one is noticed.
export function answer(source: string, path: string, query: URLSearchParams, body?: InfoRequest) {
  if (source === "hyperliquid") {
    return body && info[body.type]?.(body);
  }
  if (source === "hypurrscan") {
    return hypurrscan[decodeURIComponent(path)]?.(Number(query.get("elapsed")) || 0);
  }
  return sameOrigin(path, query);
}
