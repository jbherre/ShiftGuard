import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PipelineTable, StateBox, statusOf, type Lane } from '@shiftguard/design';
import type { PipelineRow } from '@shiftguard/api/types';
import { pipelineName } from '../adapt.js';
import { pipelinesQuery } from '../api.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { PipelineLink } from './Overview.js';

/** The list needs no cells: only what the row says. */
const summaryLane = (p: PipelineRow): Lane => ({
  id: p.pipeline,
  label: pipelineName(p),
  cells: [],
  hidden: { blocking: 0, passing: 0 },
  closes: {},
  blocking: p.blocking,
  total: p.active,
  scannerFailed: p.gate === 'failed' && p.blocking === 0,
});

export function PipelinesPage(): ReactElement {
  const { t } = useTranslation();
  const query = useQuery(pipelinesQuery);
  const title = t('pipe.pipelines');
  if (query.data === undefined) return <Waiting title={title} query={query} />;
  const rows = query.data
    .map((p) => ({
      lane: summaryLane(p),
      branch: p.source?.branch,
      counts: p.bySeverity,
      threshold: p.threshold,
      at: p.generatedAt,
      build: t('page.build', { id: p.buildId }),
    }))
    .sort(
      (a, b) =>
        b.lane.blocking - a.lane.blocking ||
        b.lane.total - a.lane.total ||
        a.lane.label.localeCompare(b.lane.label),
    );
  const failing = rows.filter((r) => statusOf(r.lane) === 'stopped').length;
  return (
    <Page
      title={title}
      lead={
        <LeadRow title={title}>
          {t('page.pipelinesSum', { failing, passing: rows.length - failing })}
        </LeadRow>
      }
    >
      {rows.length === 0 ? (
        <StateBox icon="pipe" title={t('state.emptyTitle')}>
          {t('state.emptyText')}
        </StateBox>
      ) : (
        <PipelineTable
          rows={rows}
          name={(r) => <PipelineLink id={r.lane.id} name={r.lane.label} />}
        />
      )}
    </Page>
  );
}
