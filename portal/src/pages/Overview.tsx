import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FindingsTable,
  Instrument,
  LaneName,
  Roll,
  Section,
  SeverityCounts,
  StateBox,
  TimeToFixChart,
  Trend,
  statusOf,
  useFormat,
  usePlan,
} from '@shiftguard/design';
import { pipelineName, repositoryNames, toRepositoryLane, toView } from '../adapt.js';
import { overviewQuery } from '../api.js';
import { useFindingLinks, useOpenFinding } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';

const CONNECT_GUIDE = 'https://github.com/jbherre/ShiftGuard/blob/main/docs/AWS.md';

export function OverviewPage(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const plan = usePlan();
  const openFinding = useOpenFinding();
  const query = useQuery(overviewQuery);
  const data = query.data;
  const names = repositoryNames(data?.lanes ?? []);
  const due = (data?.due ?? []).map((f) => toView(f, names));
  const link = useFindingLinks(due);
  const title = t('nav.overview');

  if (data === undefined) return <Waiting title={title} query={query} />;
  if (data.lanes.length === 0) {
    return (
      <Page title={title} lead={<LeadRow title={title} />}>
        <StateBox
          icon="pipe"
          title={t('state.emptyTitle')}
          action={
            <a className="btn sm" href={CONNECT_GUIDE} target="_blank" rel="noopener noreferrer">
              {t('state.emptyLink')}
            </a>
          }
        >
          {t('state.emptyText')}
        </StateBox>
      </Page>
    );
  }

  const lanes = data.lanes.map((l) =>
    toRepositoryLane(
      l,
      l.name === undefined
        ? t('repo.unknown')
        : t('repo.pipelines', {
            count: l.pipelines.length,
            list: format.list(l.pipelines.map(pipelineName)),
          }),
    ),
  );
  const stopped = lanes.filter((l) => statusOf(l, plan.chosen) === 'stopped').length;
  const planned = plan.chosen.size > 0;
  return (
    <Page
      title={title}
      lead={
        <>
          <h1>
            {stopped === 0 && !planned ? (
              t('repo.allPass')
            ) : (
              <>
                <Roll value={stopped} />{' '}
                {t(planned ? 'headline.repositoriesIf' : 'headline.repositories', {
                  count: stopped,
                  total: lanes.length,
                })}{' '}
                {t('headline.atGate')}
              </>
            )}
          </h1>
          <Instrument
            lanes={lanes}
            fixes={data.fixes}
            plan={plan}
            help="helpRepositories"
            entrance="overview"
            name={(lane) => (
              <LaneName lane={lane}>
                <RepositoryLink id={lane.id} name={lane.label} />
              </LaneName>
            )}
            onOpen={(cell, lane) => {
              openFinding(
                cell.id,
                lane.cells.map((c) => c.id),
              );
            }}
            legend={
              <SeverityCounts
                counts={data.active}
                render={(severity, content) => (
                  <Link to="/findings" search={{ severity }}>
                    {content}
                  </Link>
                )}
              />
            }
          />
        </>
      }
    >
      <div className="two">
        <Trend points={data.trend} title={t('trend.title', { days: data.periodDays })} />
        <TimeToFixChart times={data.timeToFix} days={data.periodDays} />
      </div>
      <Section title={t('page.due')} extra={<Link to="/findings">{t('page.seeAll')}</Link>}>
        {due.length === 0 ? (
          <p className="muted">{t('page.dueNone')}</p>
        ) : (
          <FindingsTable open={link} findings={due} label={t('page.due')} repository due />
        )}
      </Section>
    </Page>
  );
}

interface Named {
  id: string;
  name: string;
}
export const RepositoryLink = (props: Named) => <NameLink {...props} to="/repository" />;
export const PipelineLink = (props: Named) => <NameLink {...props} to="/pipeline" />;

/** The name travels to the title of its page, where the browser can do it. */
function NameLink(props: Named & { to: '/repository' | '/pipeline' }): ReactElement {
  return (
    <Link
      className="row"
      to={props.to}
      search={{ id: props.id }}
      viewTransition
      title={props.name}
      onClick={(e) => {
        // Only one element may carry the name: the title of the page we leave gives it up.
        document
          .querySelector<HTMLElement>('.pipe-name')
          ?.style.setProperty('view-transition-name', 'none');
        e.currentTarget.style.setProperty('view-transition-name', 'pipe');
      }}
    >
      {props.name}
    </Link>
  );
}
