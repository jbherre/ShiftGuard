import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SeverityCounts } from '@shiftguard/core/metrics';
import { useFormat } from '../format.js';
import { statusOf, type Lane } from '../gate.js';
import { MiniGate } from './Charts.js';
import { GateBadge } from './Severity.js';

export interface PipelineRow {
  lane: Lane;
  branch?: string | undefined;
  counts: SeverityCounts;
  threshold: string;
  at: string;
  build: ReactNode;
}

export function PipelineTable(props: {
  rows: readonly PipelineRow[];
  name: (row: PipelineRow) => ReactNode;
  action?: (row: PipelineRow) => ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const max = Math.max(1, ...props.rows.map((r) => r.lane.total));
  return (
    <div className="wrap">
      <table className="stack t-pipe" aria-label={t('pipe.pipelines')}>
        <thead>
          <tr>
            <th scope="col">{t('pipe.name')}</th>
            <th scope="col">{t('pipe.gate')}</th>
            <th scope="col">{t('find.title')}</th>
            <th scope="col" className="r">
              {t('pipe.stopping')}
            </th>
            <th scope="col" className="r">
              {t('pipe.total')}
            </th>
            <th scope="col">{t('pipe.last')}</th>
            {props.action !== undefined && (
              <th scope="col">
                <span className="vh">{t('pipe.actions')}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr key={r.lane.id}>
              <td>
                {props.name(r)}
                {r.branch !== undefined && <small>{r.branch}</small>}
              </td>
              <td>
                <GateBadge status={statusOf(r.lane)} />
              </td>
              <td data-l={t('find.title')}>
                <MiniGate
                  counts={r.counts}
                  blocking={r.lane.blocking}
                  threshold={r.threshold}
                  max={max}
                />
              </td>
              <td className="r num" data-l={t('pipe.stopping')}>
                {format.number(r.lane.blocking)}
              </td>
              <td className="r num" data-l={t('pipe.total')}>
                {format.number(r.lane.total)}
              </td>
              <td data-l={t('pipe.last')}>
                {format.time(r.at)}
                <small>{r.build}</small>
              </td>
              {props.action !== undefined && <td className="t-act">{props.action(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
