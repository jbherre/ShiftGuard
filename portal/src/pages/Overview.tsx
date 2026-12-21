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
import { findingId, namesOf, toLane, toView } from '../adapt.js';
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
  const names = namesOf(data?.lanes ?? []);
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

  const lanes = data.lanes.map((l) => toLane(l, format.ago(l.generatedAt)));
  const stopped = lanes.filter((l) => statusOf(l, plan.chosen) === 'stopped').length;
  const planned = plan.chosen.size > 0;
  return (
    <Page
      title={title}
      lead={
        <>
          <h1>
            {stopped === 0 && !planned ? (
              t('state.allPassTitle')
            ) : (
              <>
                <Roll value={stopped} />{' '}
                {t(planned ? 'headline.pipelinesIf' : 'headline.pipelines', {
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
            help="helpPipelines"
            entrance="overview"
            name={(lane) => (
              <LaneName lane={lane}>
                <PipelineLink id={lane.id} name={lane.label} />
              </LaneName>
            )}
            onOpen={(cell, lane) => {
              openFinding(
                findingId(lane.id, cell.id),
                lane.cells.map((c) => findingId(lane.id, c.id)),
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
          <FindingsTable open={link} findings={due} label={t('page.due')} pipeline due />
        )}
      </Section>
    </Page>
  );
}

/** The name travels to the title of its page, where the browser can do it. */
export function PipelineLink(props: { id: string; name: string }): ReactElement {
  return (
    <Link
      className="row"
      to="/pipeline"
      search={{ id: props.id }}
      viewTransition
      title={props.name}
      onClick={(e) => {
        e.currentTarget.style.setProperty('view-transition-name', 'pipe');
      }}
    >
      {props.name}
    </Link>
  );
}
