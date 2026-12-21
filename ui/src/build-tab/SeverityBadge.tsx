import * as React from 'react';
import type { Severity } from '../shared/report.js';

const ICON: Record<Severity, string> = {
  critical: '◆',
  high: '▲',
  medium: '●',
  low: '▼',
  info: '○',
};

/** Severity is never conveyed by color alone: icon + text + color. */
export function SeverityBadge(props: { severity: Severity; muted?: boolean }): React.ReactElement {
  return (
    <span
      className={`sg-badge sg-sev-${props.severity}${props.muted === true ? ' sg-badge-muted' : ''}`}
    >
      <span aria-hidden="true">{ICON[props.severity]}</span> {props.severity}
    </span>
  );
}
