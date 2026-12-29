import { useId, useState } from "react";
import {
  Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { formatAxisCurrency, formatCompactCurrency2, formatCurrency, formatPercent } from "../lib/formatters";
import ButtonGroup from "./ButtonGroup";

const tick = { fill: "var(--muted-foreground)", fontSize: 11 };
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const views = [
  { value: "total", label: "Cumulative" },
  { value: "daily", label: "Daily" },
];

function InterestTooltip({ active, payload, daily }) {
  const day = active && payload?.[0]?.payload;
  if (!day) return null;

  return (
    <div className="space-y-1 rounded-sm border border-border bg-card p-3 text-xs tabular-nums shadow-lg">
      <p className="text-muted-foreground">{shortDate.format(day.time)}, {new Date(day.time).getUTCFullYear()} UTC</p>
      {daily ? (
        <>
          <p>Interest {formatCurrency(day.interest, 2)}</p>
          <p>Eligible supply {formatCompactCurrency2(day.supply)}</p>
          <p>Annual rate {formatPercent(day.rate * 100, 4)}</p>
        </>
      ) : (
        <>
          <p>Earned {formatCurrency(day.earned, 2)}</p>
          {day.paid !== null && <p>Paid {formatCurrency(day.paid, 2)}</p>}
        </>
      )}
    </div>
  );
}

export default function UsdcRevenueChart({ days }) {
  const gradient = useId();
  const [view, setView] = useState("total");
  const daily = view === "daily";
  const latest = days.at(-1);
  const showPayments = !daily && latest.paid !== null;

  return (
    <section className="rounded-sm border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="space-y-1">
          <h2 className="text-lg font-light text-foreground">Reserve interest</h2>
          <p className="text-xs text-muted-foreground">
            {shortDate.format(latest.time)} · {formatCurrency(latest.interest)} earned
            {" "}on {formatCompactCurrency2(latest.supply)} USDC at {formatPercent(latest.rate * 100)} APR
          </p>
        </div>
        <ButtonGroup kind="segmented" size="sm" options={views} value={view} onChange={setView} />
      </div>
      <div className="flex items-center gap-4 px-5 text-xs text-muted-foreground">
        <span className="qf-usdc-key">{daily ? "Daily interest" : "Earned"}</span>
        {showPayments && <span className="qf-usdc-key is-paid">Paid to fund</span>}
      </div>
      <div
        className="overflow-hidden px-3 py-4"
        role="img"
        aria-label={daily ? "Interest earned per day" : "Cumulative USDC reserve revenue"}
      >
        <ResponsiveContainer width="100%" height={240}>
          <ComposedChart data={days} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.18} />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="time" tickFormatter={shortDate.format} tick={tick} tickLine={false}
              axisLine={false} interval="preserveStartEnd" minTickGap={36} dy={8}
            />
            <YAxis
              domain={[daily ? "auto" : 0, "auto"]} tickFormatter={formatAxisCurrency}
              width={54} tick={tick} tickLine={false} axisLine={false}
            />
            <Tooltip
              content={<InterestTooltip daily={daily} />} cursor={{ stroke: "var(--muted-foreground)" }}
              isAnimationActive={false}
            />
            <Area
              dataKey={daily ? "interest" : "earned"} fill={`url(#${gradient})`} fillOpacity={1}
              stroke="var(--primary)" strokeWidth={2} dot={false} isAnimationActive={false}
            />
            {showPayments && (
              <Line
                dataKey="paid" type="stepAfter" stroke="var(--flow-buy)" strokeWidth={2}
                dot={false} isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
