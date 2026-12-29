import { ChevronDown, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { fetchProtocolRevenue } from "../api/defillama";
import { fetchUsdcInterestHistory, fetchUserNonFundingLedgerUpdates } from "../api/hyperliquid";
import ButtonGroup from "../components/ButtonGroup";
import UsdcRevenueChart from "../components/UsdcRevenueChart";
import { usePollingResource } from "../hooks/usePollingResource";
import { cx } from "../lib/cx";
import { formatCompactCurrency2, formatCurrency } from "../lib/formatters";
import {
  buildUsdcRevenue,
  parseUsdcInterest,
  parseUsdcPayments,
  summarizeRevenueMix,
  USDC_INTEREST_ACCOUNT,
  USDC_INTEREST_START,
} from "../lib/usdcRevenue";

const RULES = "https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/aligned-quote-assets";
const LEDGER = `https://app.hyperliquid.xyz/explorer/address/${USDC_INTEREST_ACCOUNT}`;
const DEFILLAMA = "https://defillama.com/protocol/hyperliquid?fees=true";
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const poll = { intervalMs: 300_000, staleTimeMs: 60_000 };
const windows = [
  { value: 1, label: "1D" },
  { value: 7, label: "7D" },
  { value: 30, label: "30D" },
  { value: 90, label: "90D" },
  { value: "all", label: "Since AQAv2" },
];
const sources = [
  { key: "interest", label: "USDC interest", note: "Reserve interest earned", color: "var(--primary)" },
  { key: "trading", label: "Net trading fees", note: "Perps, spot and outcomes", color: "var(--flow-buy)" },
  { key: "other", label: "Other revenue", note: "Priority fees and auction burns", color: "var(--muted-foreground)" },
];

async function fetchInterest() {
  return parseUsdcInterest(await fetchUsdcInterestHistory());
}

async function fetchPayments() {
  const ledger = await fetchUserNonFundingLedgerUpdates({
    user: USDC_INTEREST_ACCOUNT,
    startTime: USDC_INTEREST_START,
  });
  return parseUsdcPayments(ledger);
}

function SourceLink({ href, children }) {
  return (
    <a className="qf-quiet-link inline-flex items-center gap-1 whitespace-nowrap text-xs"
      href={href} target="_blank" rel="noreferrer noopener">
      {children} <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}

function RevenueMetric({ label, amount, children, fallback = "—" }) {
  return (
    <article className="rounded-sm border border-border bg-card p-3 sm:p-4">
      <h2 className="text-xs uppercase text-muted-foreground">{label}</h2>
      <p
        className="mt-2 text-2xl font-light tabular-nums"
        title={amount === null ? undefined : formatCurrency(amount, 2)}
      >
        {amount === null ? fallback : formatCompactCurrency2(amount)}
      </p>
      {children && <p className="mt-1 text-xs text-muted-foreground">{children}</p>}
    </article>
  );
}

function RevenueSummary({ revenue }) {
  const { days, periods, earned, paid, outstanding } = revenue;
  const last = periods.find((period) => period.lastPayment);
  const current = periods.find((period) => period.status === "Accruing");
  const next = periods.findLast((period) => ["Scheduled", "Due", "Partial"].includes(period.status));
  const dueDate = paid === null ? null : (next ?? current)?.due;

  return (
    <section className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
      <RevenueMetric label="Interest earned" amount={earned}>
        {days.length > 0 && `Since ${date.format(days[0].time)}`}
      </RevenueMetric>
      <RevenueMetric label="Paid to fund" amount={paid}>
        {last && `Latest ${date.format(last.lastPayment)}`}
      </RevenueMetric>
      <RevenueMetric label="Unpaid interest" amount={outstanding}>
        {current && outstanding !== null && `${formatCompactCurrency2(current.earned)} this cycle`}
      </RevenueMetric>
      <RevenueMetric
        label="Next payment"
        amount={next ? next.earned - next.paid : null}
        fallback={dueDate ? "Accruing" : "—"}
      >
        {dueDate && `Due ${date.format(dueDate)}`}
      </RevenueMetric>
    </section>
  );
}

function RevenueBreakdown({ days, protocol }) {
  const [windowDays, setWindowDays] = useState(30);
  const mix = summarizeRevenueMix(days, protocol.data, windowDays);

  return (
    <section className="space-y-4 rounded-sm border border-border bg-card p-4 sm:p-5" aria-label="Protocol revenue">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-light">
            Protocol revenue {mix && <span className="ml-2 tabular-nums" title={formatCurrency(mix.total, 2)}>{formatCompactCurrency2(mix.total)}</span>}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {mix && <span>{date.formatRange(mix.start, mix.end)} UTC ·</span>}
            <SourceLink href={DEFILLAMA}>DefiLlama</SourceLink>
          </div>
        </div>
        <ButtonGroup
          className="qf-revenue-windows" kind="segmented" size="sm"
          options={windows} value={windowDays} onChange={setWindowDays}
        />
      </div>
      {mix ? (
        <>
          <div className="qf-revenue-bar" aria-hidden="true">
            {sources.map(({ key, color }) => (
              <span key={key} style={{ width: `${mix[key] / mix.total * 100}%`, background: color }} />
            ))}
          </div>
          <dl className="qf-revenue-mix">
            {sources.map(({ key, label, note, color }) => (
              <div key={key} style={{ "--source-color": color }}>
                <dt className="text-sm">{label}</dt>
                <dd className="tabular-nums" title={formatCurrency(mix[key], 2)}>
                  <span className="text-xl font-light">{(mix[key] / mix.total * 100).toFixed(1)}%</span>
                  <span className="text-sm text-muted-foreground">{formatCompactCurrency2(mix[key])}</span>
                </dd>
                <dd className="text-xs text-muted-foreground">{note}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          {protocol.isLoading ? "Loading revenue breakdown…" : "Complete revenue data is unavailable for this period."}
        </p>
      )}
    </section>
  );
}

function PaymentRow({ period }) {
  const [open, setOpen] = useState(false);
  const { start, end, earned, paid, due, lastPayment, status, transfers } = period;
  const label = date.formatRange(start, end);
  const Chevron = open ? ChevronDown : ChevronRight;
  const paymentStatus = (
    <span className={cx("text-xs", status === "Paid" ? "text-profit" : "text-muted-foreground")}>
      {status ?? "—"}
    </span>
  );

  return (
    <>
      <tr>
        <td>
          <span>{label}</span>
          <span className="block text-xs text-muted-foreground sm:hidden">Due {date.format(due)}</span>
        </td>
        <td className="hidden sm:table-cell">{date.format(due)}</td>
        <td className="text-right tabular-nums">{formatCurrency(earned, 2)}</td>
        <td className="text-right tabular-nums">
          {transfers.length ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 hover:text-primary"
              aria-expanded={open}
              aria-label={`${open ? "Hide" : "Show"} transfers for ${label}, ${formatCurrency(paid, 2)} paid`}
              onClick={() => setOpen(!open)}
            >
              {formatCurrency(paid, 2)} <Chevron className="size-3" aria-hidden="true" />
            </button>
          ) : "—"}
          <span className="block sm:hidden">{paymentStatus}</span>
        </td>
        <td className="hidden sm:table-cell">{lastPayment ? date.format(lastPayment) : "—"}</td>
        <td className="hidden sm:table-cell">{paymentStatus}</td>
      </tr>
      {open && (
        <tr className="bg-muted/40">
          <td colSpan={6}>
            <ul className="space-y-1 text-xs tabular-nums">
              {transfers.map(({ time, amount }) => (
                <li key={time} className="flex flex-wrap justify-between gap-2">
                  <span className="text-muted-foreground">{date.format(time)} UTC</span>
                  <span>{formatCurrency(amount, 6)} USDC</span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function Payments({ periods }) {
  return (
    <section className="rounded-sm border border-border bg-card">
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-lg font-light">Assistance Fund payments</h2>
          <p className="text-xs text-muted-foreground">
            Payments are due 8 days after each 30-day period. Select a paid amount to see its transfers.
          </p>
        </div>
        <SourceLink href={LEDGER}>Interest account</SourceLink>
      </div>
      <div className="overflow-x-auto">
        <table className="qf-usdc-table w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col">Interest period</th>
              <th scope="col" className="hidden sm:table-cell">Due date</th>
              <th scope="col" className="text-right">Earned</th>
              <th scope="col" className="text-right">Paid to fund</th>
              <th scope="col" className="hidden sm:table-cell">Last transfer</th>
              <th scope="col" className="hidden sm:table-cell">Status</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((period) => <PaymentRow key={period.start} period={period} />)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function UsdcRevenuePage() {
  const interest = usePollingResource(fetchInterest, [], { ...poll, cacheKey: "usdc:interest" });
  const payments = usePollingResource(fetchPayments, [], { ...poll, cacheKey: "usdc:payments" });
  const protocol = usePollingResource(fetchProtocolRevenue, [], { ...poll, cacheKey: "usdc:protocol" });
  const revenue = useMemo(() => buildUsdcRevenue(interest.data, payments.data), [interest.data, payments.data]);
  const resources = [[interest, "interest history"], [payments, "payments"], [protocol, "protocol revenue"]];
  const busy = resources.some(([resource]) => resource.isLoading || resource.isRefreshing);

  return (
    <div className="space-y-4">
      <div className="qf-usdc-intro">
        <h2 className="text-lg">USDC Revenue</h2>
        <p className="text-sm text-muted-foreground">
          Hyperliquid earns about 90% of the yield on eligible USDC reserves after costs.
          Circle issues USDC and Coinbase manages the treasury.
        </p>
        <div className="flex items-center gap-4">
          <SourceLink href={RULES}>AQAv2 rules</SourceLink>
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-card text-muted-foreground hover:text-foreground"
            onClick={() => resources.forEach(([resource]) => resource.retry())}
            disabled={busy}
            aria-label="Refresh USDC revenue"
            title="Refresh USDC revenue"
          >
            <RefreshCw className={cx("size-4", busy && "qf-spin")} aria-hidden="true" />
          </button>
        </div>
      </div>

      {resources.map(([resource, label]) =>
        resource.error && (
          <p key={label} role="alert" className="text-sm text-muted-foreground">
            Unable to refresh {label}. {resource.data ? "Showing the last available data." : "Try refreshing again."}
          </p>
        )
      )}
      {revenue.periods.length ? (
        <>
          <RevenueSummary revenue={revenue} />
          {revenue.days.length > 0 && <RevenueBreakdown days={revenue.days} protocol={protocol} />}
          {revenue.days.length > 0 && <UsdcRevenueChart days={revenue.days} />}
          <Payments periods={revenue.periods} />
          <p className="text-xs text-muted-foreground">Hyperliquid interest and payments in USDC · DefiLlama revenue in USD · Dates in UTC</p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          {busy ? "Loading USDC revenue…" : "No USDC revenue data available."}
        </p>
      )}
    </div>
  );
}
