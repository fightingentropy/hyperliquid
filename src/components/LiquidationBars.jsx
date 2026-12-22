import { useId } from "react";
import { DefaultZIndexes, ZIndexLayer, usePlotArea, useXAxisScale, useYAxisScale } from "recharts";

const BAR_GAP = 4;

// Left edge and width of the short and long bar in one price level, matching
// how recharts places two <Bar>s of `barSize`: full size while they fit, and
// sharing 90% of the level once there are too many levels for that.
export function placeBars(levelWidth, barSize) {
  if (2 * barSize >= levelWidth) {
    const width = (levelWidth / 2) * 0.9;
    return { width, short: -levelWidth / 2, long: width - levelWidth / 2 };
  }
  const gap = 2 * barSize + BAR_GAP >= levelWidth ? 0 : BAR_GAP;
  const short = Math.floor((levelWidth - 2 * barSize - gap) / 2) - levelWidth / 2;
  return { width: barSize, short, long: short + barSize + gap };
}

function drawBars(points, dataKey, left, width, x, y) {
  const floor = y(0);
  const across = width.toFixed(4);
  return points
    .filter((point) => Number.isFinite(point[dataKey]))
    .map((point) => {
      const top = y(point[dataKey]);
      const height = (floor - top).toFixed(4);
      return <path key={point.index} d={`M${(x(point.index) + left).toFixed(4)},${top.toFixed(4)}h${across}v${height}h-${across}Z`} />;
    });
}

// The short and long bars as plain shapes. <Bar> wraps each one in a group with
// its own event handlers, and drawing those took most of every refresh. The
// bars stay separate shapes: they are thinner than a pixel, and merging a side
// into one path makes Chrome smooth them differently.
export default function LiquidationBars({ points, barSize, shortColor, longColor }) {
  const clipId = useId();
  const x = useXAxisScale();
  const y = useYAxisScale("level");
  const plot = usePlotArea();

  if (!x || !y || !plot || points.length < 2) {
    return null;
  }

  const bars = placeBars(x(1) - x(0), barSize);

  return (
    <ZIndexLayer zIndex={DefaultZIndexes.bar}>
      {/* Like recharts, clips the sides only: the bars end partway through a pixel row, and a clip there would drop that row. */}
      <clipPath id={clipId}>
        <rect x={plot.x} y={plot.y - plot.height / 2} width={plot.width} height={plot.height * 2} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <g fill={shortColor}>{drawBars(points, "shortBar", bars.short, bars.width, x, y)}</g>
        <g fill={longColor}>{drawBars(points, "longBar", bars.long, bars.width, x, y)}</g>
      </g>
    </ZIndexLayer>
  );
}
