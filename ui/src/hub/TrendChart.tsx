import * as React from 'react';
import type { TrendPoint } from '../shared/hub.js';
import type { Severity } from '../shared/report.js';

const SERIES: Severity[] = ['critical', 'high', 'medium', 'low'];
const W = 640;
const H = 220;
const PAD = { left: 40, right: 12, top: 12, bottom: 28 };

/** Lines of active findings by severity over time. Every value is also in the table below. */
export function TrendChart(props: { points: TrendPoint[] }): React.ReactElement {
  const { points } = props;
  const max = Math.max(1, ...points.flatMap((p) => SERIES.map((s) => p.counts[s])));
  const x = (i: number): number =>
    PAD.left + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - PAD.left - PAD.right));
  const y = (v: number): number => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const first = points[0];
  const last = points[points.length - 1];
  const label =
    first === undefined || last === undefined
      ? 'No data'
      : `Active findings from ${first.day} to ${last.day}: ${SERIES.map((s) => `${s} ${String(first.counts[s])} to ${String(last.counts[s])}`).join(', ')}`;

  return (
    <svg
      className="sg-trend"
      viewBox={`0 0 ${String(W)} ${String(H)}`}
      role="img"
      aria-label={label}
    >
      {[0, 0.5, 1].map((t) => (
        <g key={t}>
          <line
            className="sg-trend-grid"
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(max * t)}
            y2={y(max * t)}
          />
          <text className="sg-trend-axis" x={PAD.left - 6} y={y(max * t) + 4} textAnchor="end">
            {Math.round(max * t)}
          </text>
        </g>
      ))}
      {SERIES.map((s) => (
        <polyline
          key={s}
          className={`sg-trend-line sg-stroke-${s}`}
          points={points.map((p, i) => `${String(x(i))},${String(y(p.counts[s]))}`).join(' ')}
        />
      ))}
      {first !== undefined && (
        <text className="sg-trend-axis" x={PAD.left} y={H - 8}>
          {first.day}
        </text>
      )}
      {last !== undefined && points.length > 1 && (
        <text className="sg-trend-axis" x={W - PAD.right} y={H - 8} textAnchor="end">
          {last.day}
        </text>
      )}
    </svg>
  );
}
