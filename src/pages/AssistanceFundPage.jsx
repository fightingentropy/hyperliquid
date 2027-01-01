import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownLeft, ArrowDownToLine, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, CircleDollarSign,
  Crosshair, Layers, RefreshCw, Wallet, X,
} from "lucide-react";
import { createFundBuysLoader, fetchFundDay, fetchFundHistory, HISTORY_MS, HYPE_SPOT } from "../api/fundBuys";
import { fetchCandles, fetchOpenOrders, fetchSpotClearinghouseState, fetchUsdcPayments } from "../api/hyperliquid";
import FundBuysChart from "../components/FundBuysChart";
import { usePollingResource } from "../hooks/usePollingResource";
import {
  attachFundBuys, DAY, estimatePaymentBalance, FUND_INTERVALS, monthlyFundBuys, paymentBuybacks, summarizeBuys, totalBuys,
} from "../lib/assistanceFund";
import { cx } from "../lib/cx";
import { formatCompactCurrency2, formatCount, formatCurrency, formatPercent, formatPrice, shortAddress } from "../lib/formatters";
import { ASSISTANCE_FUND } from "../lib/usdcRevenue";
import "./AssistanceFundPage.css";

const poll = { intervalMs: 10 * 60_000 };
const user = ASSISTANCE_FUND;
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const month = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
const time = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", timeStyle: "medium" });

async function loadCandles(interval) {
  const { ms, count, start } = FUND_INTERVALS[interval];
  const latest = Math.floor(Date.now() / ms) * ms;
  const startTime = start ?? latest - (count - 1) * ms;
  const rows = await fetchCandles({ coin: HYPE_SPOT, interval: ms === DAY ? "1d" : interval, startTime });
  const candles = rows.map(({ t, o, h, l, c }) => ({
    time: Number(t), open: Number(o), high: Number(h), low: Number(l), close: Number(c),
  }));
  if (!candles.length || candles.some((candle) => Object.values(candle).some((value) => !Number.isFinite(value) || value <= 0))) {
    throw new Error("No spot prices available.");
  }
  if (ms === DAY && (candles.at(-1).time < latest || candles.some((row, i) => row.time !== startTime + i * DAY))) {
    throw new Error("Incomplete HYPE price history.");
  }
  return candles;
}

async function loadWallet() {
  const { balances } = await fetchSpotClearinghouseState({ user });
  const usdc = balances.find(({ coin }) => coin === "USDC");
  const hype = balances.find(({ coin }) => coin === "HYPE");
  return {
    available: Number(usdc?.total ?? 0) - Number(usdc?.hold ?? 0),
    total: Number(usdc?.total ?? 0),
    hype: Number(hype?.total ?? 0),
  };
}

async function loadBid() {
  const orders = await fetchOpenOrders({ user });
  const [best] = orders.filter((order) => order.coin === HYPE_SPOT && order.side === "B" &&
    order.sz > 0 && order.limitPx > 0 && Number.isFinite(order.sz * order.limitPx))
    .sort((a, b) => b.limitPx - a.limitPx);
  return best ? { price: Number(best.limitPx), size: Number(best.sz), usd: best.sz * best.limitPx } : null;
}

function FundSummary({ totals, period, wallet }) {
  const long = period === "All-time";
  const prefix = long && totals ? "≈" : "";
  const metrics = [
    [ArrowDownLeft, `${period} buybacks`, prefix + (long ? formatCompactCurrency2(totals?.usd) : formatCurrency(totals?.usd))],
    [Layers, `${period} HYPE bought`, prefix + (long ? formatCount(totals?.size) : totals ? amount.format(totals.size) : "—")],
    [Crosshair, `${period} avg. price`, prefix + formatPrice(totals?.average)],
    [CircleDollarSign, "Available USDC", formatCurrency(wallet?.available)],
  ];
  return (
    <dl className="af-summary">
      {metrics.map(([Icon, label, value]) => (
        <div className="af-panel" key={label}>
          <dt><Icon size={15} aria-hidden="true" />{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function timeLeft(hours) {
  if (hours == null) return "—";
  if (hours === 0) return "0h";
  if (hours < 1 / 60) return "<1m";
  if (hours < 1) return `≈${Math.round(hours * 60)}m`;
  return `≈${Math.round(hours * 10) / 10}h`;
}

function FundWallet({ wallet, bid, payment, estimate }) {
  return (
    <section className="af-panel af-wallet">
      <header>
        <h2><Wallet size={17} aria-hidden="true" /> Fund wallet</h2>
        <Link className="qf-quiet-link" to={`/wallets/${user}`}>
          {shortAddress(user)} <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </header>
      <dl>
        <div><dt>HYPE balance</dt><dd>{wallet ? amount.format(wallet.hype) : "—"}</dd></div>
        <div><dt>Total USDC</dt><dd>{formatCurrency(wallet?.total, 2)}</dd></div>
        <div>
          <dt>Highest limit bid</dt>
          <dd>{bid.data ? `${amount.format(bid.data.size)} HYPE @ ${formatPrice(bid.data.price)}`
            : bid.hasLoaded ? "No open bid" : "—"}</dd>
        </div>
      </dl>
      <dl>
        <div>
          <dt><Link className="qf-quiet-link" to="/usdc-revenue">Latest AQAv2 payment <ArrowUpRight size={14} /></Link></dt>
          <dd>{formatCurrency(payment?.amount, 2)}</dd>
        </div>
        {payment && <div><dt>Received</dt><dd>{date.format(payment.time)}, {time.format(payment.time)} UTC</dd></div>}
        {payment?.buybacks && <div>
          <dt>Buybacks since payment</dt>
          <dd className="af-mint">{payment.buybacks.estimated && "≈"}{formatCurrency(payment.buybacks.usd, 2)}</dd>
        </div>}
        {estimate && <>
          <div className="af-remaining">
            <dt>Est. remaining ({formatPercent(estimate.remaining / payment.amount * 100, 1)})</dt>
            <dd className="af-blue">
              {formatCurrency(estimate.remaining, 2)}
              <progress value={estimate.remaining} max={payment.amount} aria-label="Estimated share of payment left" />
            </dd>
          </div>
          <div>
            <dt>{estimate.windowMs === DAY ? "24h avg. buy rate" : "Avg. buy rate since payment"}</dt>
            <dd>{estimate.hourlyRate == null ? "—" : `${formatCurrency(estimate.hourlyRate)}/hr`}</dd>
          </div>
          <div>
            <dt>Est. time left</dt>
            <dd>{estimate.remaining > 0 && estimate.hourlyRate === 0 ? "No recent buys" : timeLeft(estimate.hoursLeft)}</dd>
          </div>
        </>}
      </dl>
      {estimate && <p>Assumes the fund spends this payment first and keeps buying HYPE at the same rate.</p>}
    </section>
  );
}

const PAGE_SIZE = 8;

function RecentBuys({ fills, candles, interval, selected, clear, loading }) {
  const [page, setPage] = useState(0);
  const extended = FUND_INTERVALS[interval].ms === DAY;
  const lookup = usePollingResource(() => fetchFundDay(selected), [selected?.time], {
    enabled: interval === "30D" && selected?.usd > 0 && !selected.buys,
  });
  const trades = selected ? selected.buys ?? lookup.data : !extended && fills.data?.buys;
  const grouped = extended && !trades;
  const monthly = interval === "All" && !selected;
  const periods = selected ? selected.days ?? [selected] : candles;
  const buys = grouped ? periods.slice().reverse() : trades || [];
  const label = grouped ? (monthly ? "Monthly buys" : "Daily buys") : selected ? "Candle buys" : "Recent buys";
  const last = Math.max(0, Math.ceil(buys.length / PAGE_SIZE) - 1);
  const index = Math.min(page, last);
  const rows = buys.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE);
  return (
    <section className="af-panel af-trades">
      <header>
        <h2>{label}
          {selected?.usd != null && <span className="af-mint">{selected.estimated && "≈"}{formatCurrency(selected.usd, 2)}</span>}
        </h2>
        {selected && (
          <button type="button" onClick={clear} className="af-clear" aria-label="Clear candle filter">
            {selected.days ? month.format(selected.time) : date.format(selected.time)}
            {!extended && `, ${time.format(selected.time).slice(0, 5)} UTC`} <X size={14} />
          </button>
        )}
        <div className="af-pager">
          <span>{index + 1} / {formatCount(last + 1)}</span>
          <button type="button" disabled={!index} onClick={() => setPage(index - 1)} aria-label="Newer buys"><ChevronLeft size={16} /></button>
          <button type="button" disabled={index === last} onClick={() => setPage(index + 1)} aria-label="Older buys"><ChevronRight size={16} /></button>
        </div>
      </header>
      <table>
        <thead>
          <tr>
            <th scope="col">{grouped ? monthly ? "Month" : "Day (UTC)" : "Time (UTC)"}</th>
            <th scope="col">{grouped ? "Avg. price" : "Price"}</th>
            <th scope="col">HYPE</th><th scope="col">USDC</th><th scope="col" aria-label="Transaction" />
          </tr>
        </thead>
        <tbody>
          {grouped ? rows.map((row) => (
            <tr key={row.time}>
              <td>{monthly ? month.format(row.time) : date.format(row.time)}</td>
              <td>{formatPrice(row.size ? row.usd / row.size : null)}</td>
              <td>{row.size == null ? "—" : amount.format(row.size)}</td>
              <td className="af-mint">{row.estimated && row.usd != null && "≈"}{formatCurrency(row.usd, 2)}</td>
              <td />
            </tr>
          )) : rows.map((buy) => (
            <tr key={buy.tid}>
              <td><span>{date.format(buy.time)}</span> {time.format(buy.time)}</td>
              <td>{formatPrice(buy.price)}</td>
              <td>{amount.format(buy.size)}</td>
              <td className="af-mint">{formatCurrency(buy.usd, 2)}</td>
              <td>{buy.hash && !/^0x0+$/.test(buy.hash) && (
                <a href={`https://app.hyperliquid.xyz/explorer/tx/${buy.hash}`} target="_blank"
                  rel="noopener noreferrer" aria-label="View transaction on Hyperliquid">
                  <ArrowUpRight size={15} />
                </a>
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {grouped && selected && !selected.days && selected.usd > 0 && <p role="status">
        {lookup.isLoading ? "Loading individual buys…" : "Only the daily total is available for this date."}
      </p>}
      {!rows.length && <p role="status">
        {loading ? "Loading buys…" : !trades ? "Buy history unavailable for this period." : "No buys in this period."}
      </p>}
    </section>
  );
}

export default function AssistanceFundPage() {
  const [interval, setCandleInterval] = useState("1h");
  const [focusTime, setFocusTime] = useState(null);
  const [showPayments, setShowPayments] = useState(false);
  const [loadBuys] = useState(createFundBuysLoader);
  const { ms } = FUND_INTERVALS[interval];
  const extended = ms === DAY;
  const fills = usePollingResource(loadBuys, [], poll);
  const prices = usePollingResource(() => loadCandles(interval), [interval], poll);
  const wallet = usePollingResource(loadWallet, [], poll);
  const bid = usePollingResource(loadBid, [], poll);
  const payments = usePollingResource(fetchUsdcPayments, [], {
    ...poll, staleTimeMs: 60_000, cacheKey: "usdc:payments",
  });
  const archive = usePollingResource(fetchFundHistory, [], {
    ...poll, enabled: extended || showPayments || payments.data?.at(-1)?.time < fills.data?.since,
    cacheKey: "fund:history", staleTimeMs: poll.intervalMs,
  });
  const transfers = useMemo(() => paymentBuybacks(payments.data, fills.data, archive.data),
    [payments.data, fills.data, archive.data]);
  const latest = transfers.at(-1);
  const estimate = estimatePaymentBalance(latest, fills.data);
  const candles = useMemo(() => {
    const series = attachFundBuys(prices.data ?? [], fills.data, ms, archive.data);
    return interval === "All" ? monthlyFundBuys(series) : series;
  }, [prices.data, fills.data, archive.data, interval, ms]);
  const totals = extended ? (candles.length ? totalBuys(candles) : null) : summarizeBuys(fills.data);
  const selected = candles.find((candle) => candle.time === focusTime);
  const resources = { buys: fills, prices, wallet, bid, payments, archive };
  const failed = Object.keys(resources).filter((key) => resources[key].error);
  const busy = Object.values(resources).some((resource) => resource.isLoading || resource.isRefreshing);
  return (
    <div className="af-page">
      <h1 className="af-mobile-title">Assistance Fund</h1>
      {failed.length > 0 && <p role="alert">Couldn’t refresh {failed.join(", ")}. Retrying automatically.</p>}
      {!extended && fills.data && fills.data.asOf - fills.data.since < HISTORY_MS && (
        <p role="status">Buy history is limited to trades since {date.format(fills.data.since)}, {time.format(fills.data.since)} UTC.</p>
      )}
      {extended && !busy && !failed.length && !totals && (
        <p role="status">Some daily buy totals are missing. Totals for incomplete periods are unavailable.</p>
      )}
      <FundSummary totals={totals} period={interval === "All" ? "All-time" : extended ? "30d" : "24h"} wallet={wallet.data} />
      <FundBuysChart candles={candles} interval={interval} loading={prices.isLoading} payments={transfers} showPayments={showPayments}
        onIntervalChange={(value) => { setCandleInterval(value); setFocusTime(null); }}
        bid={bid.data} selected={selected} onSelect={setFocusTime}>
        {transfers.length > 0 && <button type="button" aria-label="AQAv2 payments" aria-expanded={showPayments}
          aria-describedby={estimate ? "af-payment-estimate" : undefined}
          onClick={() => setShowPayments(!showPayments)}>
          <ArrowDownToLine className="af-blue" size={15} /> AQAv2 payments
          {estimate && <span id="af-payment-estimate" className="af-blue">
            ≈{formatCompactCurrency2(estimate.remaining)} left
            {estimate.hoursLeft > 0 && ` · ${timeLeft(estimate.hoursLeft)}`}
          </span>}
          <ChevronDown size={14} />
        </button>}
        <div className="af-status">
          <span className={cx(fills.data && !failed.length && "is-live")} title="Refreshes every 10 minutes">
            {failed.length ? "Delayed" : fills.data ? "Updated" : "Loading"}
          </span>
          {fills.data && <time>{time.format(fills.data.asOf)} UTC</time>}
          <button type="button" aria-label="Refresh Assistance Fund" title="Refresh Assistance Fund"
            disabled={busy} onClick={() => Object.values(resources).forEach((resource) => resource.retry())}>
            <RefreshCw size={14} className={busy ? "qf-spin" : ""} />
          </button>
        </div>
      </FundBuysChart>
      <div className="af-detail">
        <RecentBuys key={`${interval}-${focusTime}`} fills={fills} candles={candles} interval={interval}
          selected={selected} clear={() => setFocusTime(null)} loading={prices.isLoading || fills.isLoading || archive.isLoading} />
        <FundWallet wallet={wallet.data} bid={bid} payment={latest} estimate={estimate} />
      </div>
    </div>
  );
}
