import * as React from 'react';
import { SEVERITIES, type Severity } from '../shared/report.js';

/**
 * Lightweight SVG charts (no charting library): a donut of active findings by severity and
 * bars by tool. Colors come from CSS classes; every value is also written as text.
 */
export function SeverityDonut(props: { counts: Record<Severity, number> }): React.ReactElement {
  const total = SEVERITIES.reduce((sum, s) => sum + props.counts[s], 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const label = SEVERITIES.map((s) => `${String(props.counts[s])} ${s}`).join(', ');

  return (
    <svg
      className="sg-donut"
      viewBox="0 0 120 120"
      role="img"
      aria-label={`Active findings by severity: ${label}`}
    >
      <circle className="sg-donut-track" cx="60" cy="60" r={radius} />
      {total > 0 &&
        SEVERITIES.map((s) => {
          const length = (props.counts[s] / total) * circumference;
          const segment = (
            <circle
              key={s}
              className={`sg-donut-segment sg-stroke-${s}`}
              cx="60"
              cy="60"
              r={radius}
              strokeDasharray={`${String(length)} ${String(circumference - length)}`}
              strokeDashoffset={String(-offset)}
            />
          );
          offset += length;
          return segment;
        })}
      <text className="sg-donut-total" x="60" y="58" textAnchor="middle">
        {total}
      </text>
      <text className="sg-donut-caption" x="60" y="76" textAnchor="middle">
        active
      </text>
    </svg>
  );
}

export function ToolBars(props: { byTool: Record<string, number> }): React.ReactElement {
  const entries = Object.entries(props.byTool).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return (
    <ul className="sg-bars" aria-label="Findings by tool">
      {entries.map(([tool, n]) => (
        <li key={tool}>
          <span className="sg-bars-label">{tool}</span>
          <span className="sg-bars-track" aria-hidden="true">
            <span className="sg-bars-fill" style={{ width: `${String((n / max) * 100)}%` }} />
          </span>
          <span className="sg-bars-value">{n}</span>
        </li>
      ))}
    </ul>
  );
}
