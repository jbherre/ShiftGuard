import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FixLanes,
  History,
  LaneState,
  PlanSummary,
  Section,
  SeverityCounts,
  StateBox,
  useFormat,
  usePlan,
} from '@shiftguard/design';
import { repositoryName, toLane } from '../adapt.js';
import { ApiError, pipelineQuery, repositoriesQuery } from '../api.js';
import { Explorer } from '../Explorer.js';
import { useOpenFinding } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { toFilters, toSearch } from '../search.js';

export function PipelinePage(): ReactElement {
  const { id } = useSearch({ from: '/pipeline' });
  // Another pipeline is another page: its plan starts empty.
  return <OnePipeline key={id} id={id} />;
}

function OnePipeline(props: { id: string }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const plan = usePlan();
  const openFinding = useOpenFinding();
  const navigate = useNavigate();
  const search = useSearch({ from: '/pipeline' });
  const query = useQuery(pipelineQuery(props.id));
  const repository = useQuery(repositoriesQuery).data?.find(
    (r) => r.name !== undefined && r.pipelines.some((p) => p.pipeline === props.id),
  );

  if (query.error instanceof ApiError && [400, 404].includes(query.error.status)) {
    return <NotFound />;
  }
  if (query.data === undefined) return <Waiting title={t('pipe.name')} query={query} />;

  const { lane: api, fixes, history } = query.data;
  const lane = toLane(api);
  return (
    <Page
      title={lane.label}
      lead={
        <>
          <LeadRow title={<span className="pipe-name">{lane.label}</span>}>
            {repository !== undefined && (
              <>
                <Link to="/repository" search={{ id: repository.id }}>
                  {repositoryName(repository)}
                </Link>
                <br />
              </>
            )}
            {api.source?.branch !== undefined &&
              `${t('page.branch', { name: api.source.branch })}, `}
            {t('page.build', { id: api.buildId })}, {format.ago(api.generatedAt)}
            <br />
            {format.list(api.tools)}
          </LeadRow>
          <div className="instrument one-pipe">
            <div>
              {lane.total === 0 ? (
                <StateBox icon="check" title={t('page.cleanPipeline')}>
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
                    entrance={`pipeline ${lane.id}`}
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
              <h2>{t('history.title')}</h2>
              <History
                scans={history.map((h) => ({
                  id: String(h.buildId),
                  label: String(h.buildId),
                  at: h.generatedAt,
                  blocking: h.blocking,
                  failed: h.gate === 'failed',
                }))}
              />
            </div>
          </div>
        </>
      }
    >
      <Section title={t('find.title')}>
        <Explorer
          filters={toFilters(search)}
          names={new Map()}
          scope={{ pipeline: props.id }}
          onChange={(filters) => {
            void navigate({
              to: '/pipeline',
              search: { ...toSearch(filters), id: props.id },
              replace: true,
              resetScroll: false,
            });
          }}
        />
      </Section>
    </Page>
  );
}

export function NotFound(): ReactElement {
  const { t } = useTranslation();
  const title = t('state.notFoundTitle');
  return (
    <Page title={title} lead={<LeadRow title={title}>{t('state.notFoundText')}</LeadRow>}>
      <p>
        <Link className="btn" to="/">
          {t('state.goHome')}
        </Link>
      </p>
    </Page>
  );
}
