import { useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, Maximize, Minimize } from "lucide-react";
import { FUND_INTERVALS } from "../lib/assistanceFund";
import { formatCompactCurrency, formatCurrency, formatPrice, formatSignedPercent } from "../lib/formatters";
import TokenMark from "./TokenMark";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const clock = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });
const up = "var(--af-up)";
const down = "var(--af-down)";

function candleLabel(time, interval) {
  if (interval === "All") return month.format(time);
  if (interval === "30D") return day.format(time);
  return `${day.format(time)}, ${clock.format(time)} UTC`;
}

function CandleDetail({ candle, interval, left }) {
  const { time, open, high, low, close, size, usd } = candle;
  return (
    <div className="af-tooltip" style={{ left }} role="tooltip">
      <strong>{candleLabel(time, interval)}</strong>
      <dl>
        <div><dt>{candle.estimated ? "Est. buybacks" : "Buybacks"}</dt><dd className="af-mint">{formatCurrency(usd, 2)}</dd></div>
        <div><dt>HYPE bought</dt><dd>{usd == null ? "—" : size.toLocaleString("en-US", { maximumFractionDigits: 2 })}</dd></div>
        <div><dt>Avg. price</dt><dd>{formatPrice(size && usd != null ? usd / size : null)}</dd></div>
      </dl>
      <dl>
        <div><dt>Open</dt><dd>{formatPrice(open)}</dd></div>
        <div><dt>High</dt><dd>{formatPrice(high)}</dd></div>
        <div><dt>Low</dt><dd>{formatPrice(low)}</dd></div>
        <div><dt>Close</dt><dd>{formatPrice(close)}</dd></div>
      </dl>
      <p>Select a candle to filter buys</p>
    </div>
  );
}

// Label the biggest buckets first. Keep the amounts below nearby wicks and
// far enough apart to read. The bars and crosshair cover every interval.
function buyLabels(points, step, plotWidth) {
  const markers = [];
  const sorted = points.filter((point) => point.usd > 0).sort((a, b) => b.usd - a.usd);
  for (const point of sorted) {
    const halfWidth = point.estimated ? 42 : 37;
    const x = Math.min(plotWidth - halfWidth - 1, Math.max(halfWidth + 3, point.x));
    if (markers.some((other) => Math.abs(other.x - x) < halfWidth + other.halfWidth + 10)) continue;
    const nearby = points.filter((p) => Math.abs(p.x - x) < halfWidth + 2 + step / 3);
    const y = Math.max(...nearby.map((p) => p.bottom)) + 25;
    markers.push({ x, y, point, halfWidth });
    if (markers.length >= Math.ceil(plotWidth / 140)) break;
  }
  return markers;
}

function priceGrid(min, range) {
  const scale = 10 ** Math.floor(Math.log10(range / 5));
  const step = scale * [1, 2, 2.5, 5, 10].find((n) => n * scale >= range / 7);
  const first = Math.ceil(min / step) * step;
  return Array.from({ length: Math.floor((min + range - first) / step) + 1 }, (_, i) => first + i * step);
}

function Plot({ candles, interval, bid, selected, onSelect, showBuys }) {
  const container = useRef(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  const right = width - 65;
  const base = height - 28;
  const volume = Math.round(height * 0.16);
  const bottom = base - (showBuys ? volume + 46 : 15);
  const step = (right - 10) / candles.length;
  const body = Math.min(28, step * 0.62);
  const min = Math.min(...candles.map((c) => c.low), bid?.price ?? Infinity);
  const max = Math.max(...candles.map((c) => c.high), bid?.price ?? -Infinity);
  const range = max - min || 0.1;
  const y = (price) => bottom - (price - min) / range * (bottom - 16);
  const points = candles.map((candle, i) => ({
    ...candle, x: 10 + (i + 0.5) * step, bottom: y(candle.low),
  }));
  const maxBuy = Math.max(0, ...points.map((point) => point.usd));
  const last = points.at(-1);
  const priceY = y(last.close);
  const priceColor = last.close >= last.open ? up : down;
  const active = points.find((point) => point.time === hover);
  const bidY = bid && Math.abs(y(bid.price) - priceY) > 22 ? y(bid.price) : null;
  // Anchor ticks to UTC midnight, so a multi-day view always includes dates.
  const strides = interval === "4h" ? [3, 6, 12, 24] : interval === "All" ? [1, 2, 3, 6, 12] : [1, 2, 3, 4, 6, 8, 12, 24];
  const stride = strides.find((n) => n * step >= 65) ?? 24;
  const tickMs = FUND_INTERVALS[interval].ms * stride;
  const hit = (event) => {
    const marker = event.target.closest("[data-marker]");
    if (marker) return Number(marker.dataset.marker);
    const x = event.clientX - container.current.getBoundingClientRect().left;
    return points[Math.floor((x - 10) / step)]?.time ?? null;
  };
  const select = (time) => onSelect(time === selected?.time ? null : time);

  return (
    <div ref={container} className="af-plot">
      {width > 100 && (
        <svg width={width} height={height} role="group" aria-label="HYPE spot candles and Assistance Fund buys"
          onPointerMove={(event) => setHover(hit(event))} onPointerLeave={() => setHover(null)}
          onClick={(event) => select(hit(event))}>
          {priceGrid(min, range).map((price) => (
            <g key={price} transform={`translate(0 ${y(price)})`}>
              <line x2={right} className="af-grid" />
              {Math.abs(priceY - y(price)) > 18 && (bidY == null || Math.abs(bidY - y(price)) > 18) && (
                <text x={width - 10} y={4} textAnchor="end">{price.toFixed(range < 1 ? 3 : 2)}</text>
              )}
            </g>
          ))}
          {showBuys && maxBuy > 0 && (
            <g transform={`translate(0 ${base - volume})`}>
              <line x2={right} className="af-grid" />
              <text x={width - 10} y={4} textAnchor="end">{formatCompactCurrency(maxBuy)}</text>
            </g>
          )}
          <text x={width - 10} y={height - 6} textAnchor="end">UTC</text>
          {points.map((p) => {
            const color = p.close >= p.open ? up : down;
            const bar = p.usd > 0 ? Math.max(2, volume * p.usd / maxBuy) : 0;
            const isSelected = selected?.time === p.time;
            const tick = interval === "All" ? new Date(p.time).getUTCMonth() % stride === 0 : p.time % tickMs === 0;
            return (
              <g key={p.time} transform={`translate(${p.x} 0)`} role="button"
                tabIndex={p.time === (selected ?? last).time ? 0 : -1}
                aria-pressed={isSelected} aria-label={`${candleLabel(p.time, interval)}, buys ${formatCurrency(p.usd, 2)}`}
                onFocus={() => setHover(p.time)} onBlur={() => setHover(null)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    select(p.time);
                  }
                  if (event.key === "Escape") { setHover(null); onSelect(null); }
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    const sibling = event.key === "ArrowLeft" ? "previousElementSibling" : "nextElementSibling";
                    const next = event.currentTarget[sibling];
                    if (next?.matches('[role="button"]')) next.focus();
                  }
                }}>
                {tick && <>
                  <line y2={base} className="af-grid" />
                  <text y={height - 6} textAnchor={p.x < 22 ? "start" : "middle"}>
                    {interval === "All" ? month.format(p.time) : p.time % 86_400_000 === 0 ? day.format(p.time) : clock.format(p.time)}
                  </text>
                </>}
                <rect x={-step / 2} width={step} height={base} fill="var(--af-mint)"
                  opacity={isSelected ? 0.13 : hover === p.time ? 0.06 : 0} />
                <line y1={y(p.high)} y2={p.bottom} stroke={color} strokeWidth="1.3" />
                <rect x={-body / 2} width={body} y={y(Math.max(p.open, p.close))} fill={color}
                  height={Math.max(1.5, Math.abs(y(p.open) - y(p.close)))} rx={1} />
                {showBuys && <rect x={-body / 2} y={base - bar} width={body} height={bar} rx={1}
                  fill="var(--af-mint)" opacity={hover === p.time || isSelected ? 1 : 0.48} />}
              </g>
            );
          })}
          {bid && <line x2={right} y1={y(bid.price)} y2={y(bid.price)} className="af-bid-line" />}
          {bidY != null && (
            <g transform={`translate(${right} ${bidY})`} className="af-bid-tag">
              <rect y={-9} width={61} height={18} rx={3} />
              <text x={30} y={4} textAnchor="middle">{bid.price.toFixed(3)}</text>
            </g>
          )}
          <g transform={`translate(0 ${priceY})`}>
            <line x2={right} stroke={priceColor} strokeOpacity=".7" strokeDasharray="3 4" />
            <rect x={right} y={-10} width={61} height={20} rx={3} fill={priceColor} />
            <text className="af-price-tag" x={right + 30} y={4} textAnchor="middle">{last.close.toFixed(3)}</text>
          </g>
          {showBuys && buyLabels(points, step, right).map(({ x, y, point, halfWidth }) => (
            <g key={point.time} className="af-marker" data-marker={point.time}>
              <line x1={point.x} y1={point.bottom + 4} x2={point.x} y2={y - 10} />
              <circle cx={point.x} cy={point.bottom + 5} r={2.5} />
              <rect x={x - halfWidth} y={y - 10} width={2 * halfWidth} height={21} rx={5} />
              <image href="/hyperliquid/coins/HYPE.svg" x={x - halfWidth + 7} y={y - 6} width={14} height={14} />
              <text x={x + 9} y={y + 4.5} textAnchor="middle">{point.estimated && "≈"}{formatCompactCurrency(point.usd)}</text>
            </g>
          ))}
          {active && <line pointerEvents="none" x1={active.x} x2={active.x} y2={base} stroke="currentColor" opacity=".45" strokeDasharray="3 4" />}
        </svg>
      )}
      {active && <CandleDetail candle={active} interval={interval} left={active.x + 235 < width ? active.x + 14 : Math.max(0, active.x - 230)} />}
    </div>
  );
}

export default function FundBuysChart({ candles, interval, loading, onIntervalChange, bid, selected, onSelect, children }) {
  const panel = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [showBuys, setShowBuys] = useState(true);
  const [showBid, setShowBid] = useState(true);
  const price = candles.at(-1)?.close;
  const change = (price / candles[0]?.open - 1) * 100;
  useEffect(() => {
    const update = () => setExpanded(document.fullscreenElement === panel.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  return (
    <section className="af-panel af-chart" ref={panel}>
      <header>
        <div className="af-pair">
          <TokenMark coin="HYPE" />
          <h2>HYPE/USDC</h2>
          <span>Spot</span>
          <strong>{formatPrice(price)}</strong>
          {price && <span title="Price change over visible candles" className={change >= 0 ? "text-profit" : "text-loss"}>
            {formatSignedPercent(change)}
          </span>}
        </div>
        <div className="af-intervals" role="group" aria-label="Candle interval or history range">
          {Object.keys(FUND_INTERVALS).map((key) => (
            <button key={key} type="button" aria-pressed={interval === key} onClick={() => onIntervalChange(key)}
              className={key === "30D" ? "af-history-start" : undefined}
              title={key === "All" ? "All time by month" : key === "30D" ? "Last 30 days by day" : undefined}>{key}</button>
          ))}
          {document.fullscreenEnabled && (
            <button type="button" aria-label={expanded ? "Exit full screen" : "Full screen"}
              onClick={() => expanded ? document.exitFullscreen() : panel.current.requestFullscreen()}>
              {expanded ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
          )}
        </div>
      </header>
      {candles.length > 0 ? (
        <Plot candles={candles} interval={interval} bid={showBid ? bid : null} selected={selected} onSelect={onSelect} showBuys={showBuys} />
      ) : <div className="af-plot" role="status">{loading ? "Loading HYPE/USDC…" : "Spot candles unavailable."}</div>}
      <footer>
        <button type="button" aria-pressed={showBuys} onClick={() => setShowBuys(!showBuys)}>
          <ChartNoAxesColumn size={16} strokeWidth={3} className="af-mint" />
          {interval === "All" ? "Monthly buys" : interval === "30D" ? "Daily buys" : "Fund buys"}
        </button>
        {bid && <button type="button" aria-pressed={showBid} onClick={() => setShowBid(!showBid)}>
          <i /> Limit bid <strong>{formatCompactCurrency(bid.usd)} @ {formatPrice(bid.price)}</strong>
        </button>}
        {children}
      </footer>
      {(interval === "All" || interval === "30D") && (
        <p className="af-source">
          {interval === "All"
            ? "Since Nov 29, 2024, excluding initial allocations. Buybacks before Jun 24, 2026 are estimates based on holdings and spot prices."
            : "Daily HYPE/USDC buys over 30 days, including today (UTC)."}
          {" "}Historical data from <a href="https://app.strata-terminal.com/buybacks/hype" target="_blank" rel="noreferrer">Strata Terminal</a>.
        </p>
      )}
    </section>
  );
}
