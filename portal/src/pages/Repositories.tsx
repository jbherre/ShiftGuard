import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { GateBadge, MiniGate, StateBox, statusOf, useFormat } from '@shiftguard/design';
import { pipelineName, toRepositoryLane } from '../adapt.js';
import { repositoriesQuery } from '../api.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { PipelineLink, RepositoryLink } from './Overview.js';

export function RepositoriesPage(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useQuery(repositoriesQuery);
  const title = t('repo.title');
  if (query.data === undefined) return <Waiting title={title} query={query} />;
  const rows = query.data.map((r) => ({ ...r, lane: toRepositoryLane(r) }));
  const failing = rows.filter((r) => statusOf(r.lane) === 'stopped').length;
  const max = Math.max(1, ...rows.map((r) => r.active));
  return (
    <Page
      title={title}
      lead={
        <LeadRow title={title}>
          {t('repo.sum', { failing, passing: rows.length - failing })}
        </LeadRow>
      }
    >
      {rows.length === 0 ? (
        <StateBox icon="repo" title={t('state.emptyTitle')}>
          {t('state.emptyText')}
        </StateBox>
      ) : (
        <div className="wrap">
          <table className="stack t-repo" aria-label={title}>
            <thead>
              <tr>
                <th scope="col">{t('repo.name')}</th>
                <th scope="col">{t('pipe.pipelines')}</th>
                <th scope="col">{t('pipe.gate')}</th>
                <th scope="col">{t('find.title')}</th>
                <th scope="col" className="r">
                  {t('repo.files')}
                </th>
                <th scope="col" className="r">
                  {t('pipe.stopping')}
                </th>
                <th scope="col" className="r">
                  {t('pipe.total')}
                </th>
                <th scope="col">{t('pipe.last')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <RepositoryLink id={r.id} name={r.lane.label} />
                    <small>{r.name === undefined ? t('repo.unknown') : r.project}</small>
                  </td>
                  <td data-l={t('pipe.pipelines')}>
                    <ul className="names">
                      {r.pipelines.map((p) => (
                        <li key={p.pipeline}>
                          <PipelineLink id={p.pipeline} name={pipelineName(p)} />
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>
                    <GateBadge status={statusOf(r.lane)} />
                  </td>
                  <td data-l={t('find.title')}>
                    <MiniGate
                      counts={r.bySeverity}
                      blocking={r.blocking}
                      threshold={r.threshold}
                      max={max}
                    />
                  </td>
                  <td className="r num" data-l={t('repo.files')}>
                    {format.number(r.files)}
                  </td>
                  <td className="r num" data-l={t('pipe.stopping')}>
                    {format.number(r.blocking)}
                  </td>
                  <td className="r num" data-l={t('pipe.total')}>
                    {format.number(r.active)}
                  </td>
                  <td data-l={t('pipe.last')}>{format.ago(r.generatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
