import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SEVERITIES, type Severity } from '@shiftguard/core/report-schema';
import type { LaneStatus } from '../gate.js';
import { Icon, type IconName } from './Icon.js';

// Octagon, triangle, diamond, inverted triangle, ring: readable without telling colors apart.
const SHAPES: Record<Severity, string> = {
  critical: 'M5 1h6l4 4v6l-4 4H5l-4-4V5z',
  high: 'M8 1.500 15.200 14H.8z',
  medium: 'M8 1l7 7-7 7-7-7z',
  low: 'M8 14.500.8 2h14.400z',
  info: 'M8 1.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zm0 2.600a3.900 3.900 0 1 1 0 7.800 3.900 3.900 0 0 1 0-7.800z',
};

export function SeverityMark(props: { severity: Severity }): ReactElement {
  return (
    <svg className="sg" data-s={props.severity} viewBox="0 0 16 16" aria-hidden="true">
      <path d={SHAPES[props.severity]} />
    </svg>
  );
}

export function SeverityLabel(props: { severity: Severity }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="sev">
      <SeverityMark severity={props.severity} />
      {t(`sev.${props.severity}`)}
    </span>
  );
}

/** "3 critical, 12 high…" with their marks, only the ones there are. */
export function SeverityCounts(props: {
  counts: Record<Severity, number>;
  render?: (severity: Severity, content: ReactNode) => ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      {SEVERITIES.filter((s) => props.counts[s] > 0).map((s) => {
        const content = (
          <>
            <SeverityMark severity={s} />
            {t(`sev.count.${s}`, { count: props.counts[s] })}
          </>
        );
        return (
          <span key={s} className="sev">
            {props.render === undefined ? content : props.render(s, content)}
          </span>
        );
      })}
    </>
  );
}

export type Tone = 'fail' | 'warn' | 'ok' | 'wait' | 'off';

export function Badge(props: { tone: Tone; icon: IconName; children: ReactNode }): ReactElement {
  return (
    <span className={`st ${props.tone}`}>
      <Icon name={props.icon} />
      {props.children}
    </span>
  );
}

export function GateBadge(props: { status: LaneStatus }): ReactElement {
  const { t } = useTranslation();
  switch (props.status) {
    case 'stopped':
      return (
        <Badge tone="fail" icon="stop">
          {t('gate.stopped')}
        </Badge>
      );
    case 'warns':
      return (
        <Badge tone="warn" icon="warn">
          {t('gate.warns')}
        </Badge>
      );
    case 'passes':
      return (
        <Badge tone="ok" icon="check">
          {t('gate.passes')}
        </Badge>
      );
  }
}
