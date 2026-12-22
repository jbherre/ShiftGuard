import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { safeHttpsUrl } from '@shiftguard/core/report-schema';
import type { RepositoryDetail } from '@shiftguard/api/types';
import {
  FixLanes,
  Icon,
  LaneState,
  MiniGate,
  PipelineTable,
  PlanSummary,
  Section,
  SeverityCounts,
  StateBox,
  useFormat,
  usePlan,
} from '@shiftguard/design';
import { pipelineName, summaryLane, toRepositoryLane } from '../adapt.js';
import { ApiError, repositoryQuery } from '../api.js';
import { Explorer } from '../Explorer.js';
import { useOpenFinding } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { toFilters, toSearch } from '../search.js';
import { PipelineLink } from './Overview.js';
import { NotFound } from './Pipeline.js';

export function RepositoryPage(): ReactElement {
  const { id } = useSearch({ from: '/repository' });
  // Another repository is another page: its plan starts empty.
  return <OneRepository key={id} id={id} />;
}

function OneRepository(props: { id: string }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const plan = usePlan();
  const openFinding = useOpenFinding();
  const navigate = useNavigate();
  const search = useSearch({ from: '/repository' });
  const query = useQuery(repositoryQuery(props.id));

  if (query.error instanceof ApiError && [400, 404].includes(query.error.status)) {
    return <NotFound />;
  }
  if (query.data === undefined) return <Waiting title={t('repo.name')} query={query} />;

  const { lane: api, fixes, pipelines, files, totalFiles } = query.data;
  const lane = toRepositoryLane(api);
  return (
    <Page
      title={lane.label}
      lead={
        <>
          <LeadRow title={<span className="pipe-name">{lane.label}</span>}>
            {api.name === undefined ? t('repo.unknownHelp') : api.project}
            <br />
            {t('unit.file', { count: api.files })}, {t('unit.finding', { count: api.active })},{' '}
            {format.ago(api.generatedAt)}
          </LeadRow>
          <div className="instrument one-pipe">
            <div>
              {lane.total === 0 ? (
                <StateBox icon="check" title={t('repo.clean')}>
                  {t(lane.scannerFailed === true ? 'page.scannerFailed' : 'find.cleanText')}
                </StateBox>
              ) : (
                <>
                  <h2>{t('plan.fixes')}</h2>
                  <p className="muted">{t('plan.fixesHelp')}</p>
                  <FixLanes
                    lane={lane}
                    fixes={fixes}
                    plan={plan}
                    entrance={`repository ${lane.id}`}
                    onOpen={(cell) => {
                      openFinding(
                        cell.id,
                        lane.cells.map((c) => c.id),
                      );
                    }}
                  />
                  <div className="keys">
                    <SeverityCounts counts={api.bySeverity} />
                  </div>
                </>
              )}
            </div>
            <div className="verdict">
              <div className="lane-now">
                <LaneState lane={lane} chosen={plan.chosen} />
              </div>
              {lane.total > 0 && <PlanSummary lanes={[lane]} plan={plan} />}
              <h2>{t('repo.scannedBy')}</h2>
              <ul className="names">
                {pipelines.map((p) => (
                  <li key={p.pipeline}>
                    <PipelineLink id={p.pipeline} name={pipelineName(p)} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      }
    >
      {files.length > 0 && (
        <Section title={t('repo.code')} help={t('repo.codeHelp')}>
          <Files id={props.id} files={files} threshold={api.threshold} />
          {totalFiles > files.length && (
            <p className="muted">{t('repo.filesMore', { n: files.length, total: totalFiles })}</p>
          )}
        </Section>
      )}
      <Section title={t('pipe.pipelines')}>
        <PipelineTable
          rows={pipelines.map((p) => ({
            lane: summaryLane(p),
            branch: p.source?.branch,
            counts: p.bySeverity,
            threshold: p.threshold,
            at: p.generatedAt,
            build: t('page.build', { id: p.buildId }),
          }))}
          name={(r) => <PipelineLink id={r.lane.id} name={r.lane.label} />}
        />
      </Section>
      <section id="findings">
        <div className="sec-h">
          <h2>{t('find.title')}</h2>
        </div>
        <Explorer
          filters={toFilters(search)}
          names={new Map()}
          scope={{ repository: props.id }}
          onChange={(filters) => {
            void navigate({
              to: '/repository',
              search: { ...toSearch(filters), id: props.id },
              replace: true,
              resetScroll: false,
            });
          }}
        />
      </section>
    </Page>
  );
}

function Files(props: {
  id: string;
  files: RepositoryDetail['files'];
  threshold: string;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const max = Math.max(1, ...props.files.map((f) => f.active));
  return (
    <div className="wrap">
      <table className="stack t-files" aria-label={t('repo.code')}>
        <thead>
          <tr>
            <th scope="col">{t('repo.file')}</th>
            <th scope="col">{t('find.title')}</th>
            <th scope="col" className="r">
              {t('pipe.stopping')}
            </th>
            <th scope="col" className="r">
              {t('pipe.total')}
            </th>
            <th scope="col">
              <span className="vh">{t('pipe.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.files.map((f) => {
            const url = safeHttpsUrl(f.codeUrl);
            return (
              <tr key={f.file}>
                <td>
                  <Link
                    className="row"
                    to="/repository"
                    search={{ id: props.id, q: f.file, group: 'none' }}
                    hash="findings"
                    translate="no"
                  >
                    <code>{f.file}</code>
                  </Link>
                </td>
                <td data-l={t('find.title')}>
                  <MiniGate
                    counts={f.bySeverity}
                    blocking={f.blocking}
                    threshold={props.threshold}
                    max={max}
                  />
                </td>
                <td className="r num" data-l={t('pipe.stopping')}>
                  {format.number(f.blocking)}
                </td>
                <td className="r num" data-l={t('pipe.total')}>
                  {format.number(f.active)}
                </td>
                <td className="t-act">
                  {url !== undefined && (
                    <a
                      className="btn sec sm"
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('repo.openFile', { file: f.file })}
                    >
                      {t('repo.viewCode')} <Icon name="link" />
                    </a>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
