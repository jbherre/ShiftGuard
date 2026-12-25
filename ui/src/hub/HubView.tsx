import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  HostFrame,
  LaneName,
  Lanes,
  PageBody,
  PipelineTable,
  Roll,
  Section,
  TipLayer,
  Trend,
  flip,
  spots,
  statusOf,
  useFormat,
  type Spots,
} from '@shiftguard/design';
import {
  freshness,
  topCwes,
  trend,
  type PipelineSummary,
  type Scope,
  type Threshold,
} from '../shared/hub.js';
import { simulatedLanes } from '../shared/view.js';

export interface HubProps {
  pipelines: PipelineSummary[];
  errors: string[];
  pinned: Readonly<Record<string, string>>;
  /** Queues the pipeline; resolves to the new run's link. */
  onQueue: (definitionId: number) => Promise<string | undefined>;
  onRefresh: () => void;
  menu?: ReactNode;
}

const DAYS = 60;

export function HubView(props: HubProps): ReactElement {
  const { pipelines, errors } = props;
  const { t } = useTranslation();
  const lanes = useMemo(() => simulatedLanes(pipelines, undefined), [pipelines]);
  const stopped = lanes.filter((l) => statusOf(l) === 'stopped').length;
  const byId = new Map(pipelines.map((p) => [String(p.definitionId), p]));
  const rows = lanes.flatMap((lane) => {
    const latest = byId.get(lane.id)?.latest;
    if (latest === undefined) return [];
    return {
      lane,
      branch: latest.branch,
      counts: latest.report.summary.bySeverity,
      threshold: latest.report.gate.threshold,
      at: latest.finishTime,
      build:
        latest.url === undefined ? (
          latest.buildNumber
        ) : (
          <a href={latest.url} target="_blank" rel="noopener noreferrer">
            {latest.buildNumber}
          </a>
        ),
    };
  });
  return (
    <HostFrame
      menu={props.menu}
      end={
        <button type="button" className="btn sec sm" onClick={props.onRefresh}>
          {t('host.refresh')}
        </button>
      }
    >
      <PageBody
        lead={
          <div className="lead-row">
            <h1>
              {stopped === 0 ? (
                t('state.allPassTitle')
              ) : (
                <>
                  <Roll value={stopped} />{' '}
                  {t('headline.pipelines', { count: stopped, total: lanes.length })}{' '}
                  {t('headline.atGate')}
                </>
              )}
            </h1>
            <p>{t('host.hubHelp')}</p>
          </div>
        }
      >
        <section>
          {errors.length > 0 && (
            <p className="alert" role="status">
              {t('host.unread', { list: errors.slice(0, 3).join('; ') })}{' '}
              {errors.length > 3 && t('host.unreadMore', { n: errors.length - 3 })}
            </p>
          )}
          <PipelineTable
            rows={rows}
            name={(r) => <b>{r.lane.label}</b>}
            action={(r) => (
              <ScanNow name={r.lane.label} onQueue={() => props.onQueue(Number(r.lane.id))} />
            )}
          />
        </section>
        <Simulator pipelines={pipelines} today={stopped} />
        <Trend points={trend(pipelines)} title={t('trend.title', { days: DAYS })} />
        <div className="two">
          <Freshness pipelines={pipelines} pinned={props.pinned} />
          <Learning pipelines={pipelines} />
        </div>
      </PageBody>
      <TipLayer />
    </HostFrame>
  );
}

type Queue =
  | { kind: 'idle' | 'confirm' | 'queuing' }
  | { kind: 'queued'; url: string | undefined }
  | { kind: 'failed'; error: string };

/** It spends minutes of the organization's agents, so it asks first. */
function ScanNow(props: {
  name: string;
  onQueue: () => Promise<string | undefined>;
}): ReactElement {
  const { t } = useTranslation();
  const [state, setState] = useState<Queue>({ kind: 'idle' });
  const queue = () => {
    setState({ kind: 'queuing' });
    props.onQueue().then(
      (url) => {
        setState({ kind: 'queued', url });
      },
      (error: unknown) => {
        setState({ kind: 'failed', error: error instanceof Error ? error.message : String(error) });
      },
    );
  };
  const start = (
    <button
      type="button"
      className="btn sec sm"
      aria-label={`${t('host.scanNow')}: ${props.name}`}
      onClick={() => {
        setState({ kind: 'confirm' });
      }}
    >
      {t('host.scanNow')}
    </button>
  );
  switch (state.kind) {
    case 'idle':
      return start;
    case 'confirm':
      return (
        <span className="confirm" role="group" aria-label={t('host.scanNow')}>
          <span>{t('host.scanConfirm', { name: props.name })}</span>
          <button type="button" className="btn sm" autoFocus onClick={queue}>
            {t('host.scanYes')}
          </button>
          <button
            type="button"
            className="btn sec sm"
            onClick={() => {
              setState({ kind: 'idle' });
            }}
          >
            {t('host.cancel')}
          </button>
        </span>
      );
    case 'queuing':
      return <span role="status">{t('host.queuing')}</span>;
    case 'queued':
      return (
        <span role="status">
          {state.url === undefined ? (
            t('host.queuedPlain')
          ) : (
            <a href={state.url} target="_blank" rel="noopener noreferrer">
              {t('host.queued')}
            </a>
          )}
        </span>
      );
    case 'failed':
      return (
        <span className="confirm">
          <span role="alert">{t('host.queueFailed', { error: state.error })}</span>
          {start}
        </span>
      );
  }
}

const LEVELS: readonly Threshold[] = ['critical', 'high', 'medium', 'none'];

/** Moves the post: the same findings change side, each one from where it was. */
function Simulator(props: { pipelines: PipelineSummary[]; today: number }): ReactElement {
  const { pipelines, today } = props;
  const { t } = useTranslation();
  const [threshold, setThreshold] = useState<Threshold>(
    pipelines[0]?.latest.report.gate.threshold ?? 'high',
  );
  const [scope, setScope] = useState<Scope>('all');
  const lanes = useMemo(
    () => simulatedLanes(pipelines, { threshold, scope }),
    [pipelines, threshold, scope],
  );
  const root = useRef<HTMLDivElement>(null);
  const before = useRef<Spots>(undefined);
  const move = (change: () => void) => {
    if (root.current !== null) before.current = spots(root.current);
    change();
  };
  useLayoutEffect(() => {
    if (before.current !== undefined && root.current !== null) flip(root.current, before.current);
    before.current = undefined;
  }, [lanes]);

  const stopped = lanes.filter((l) => statusOf(l) === 'stopped').length;
  const uncompared = pipelines.filter((p) => p.latest.report.comparison === undefined).length;
  let difference = t('host.simSame');
  if (stopped > today) difference = t('host.simMore', { n: stopped - today });
  if (stopped < today) difference = t('host.simLess', { n: today - stopped });
  return (
    <Section title={t('host.simulator')} help={t('host.simulatorHelp')}>
      <div className="sim-bar">
        <fieldset className="togs">
          <legend className="vh">{t('host.simStop')}</legend>
          {LEVELS.map((level) => (
            <label key={level} className="tog">
              <input
                type="radio"
                name="simulator"
                checked={level === threshold}
                onChange={() => {
                  move(() => {
                    setThreshold(level);
                  });
                }}
              />
              <span>{t(`host.simLevel.${level}`)}</span>
            </label>
          ))}
        </fieldset>
        <label className="check">
          <input
            type="checkbox"
            checked={scope === 'new'}
            onChange={(e) => {
              const next = e.target.checked ? 'new' : 'all';
              move(() => {
                setScope(next);
              });
            }}
          />
          {t('host.simNew')}
        </label>
      </div>
      <Lanes ref={root} className="sim" lanes={lanes} name={(lane) => <LaneName lane={lane} />} />
      <p className="sim-now" role="status">
        <b>{t('host.simResult', { count: stopped, total: lanes.length })}</b>
        {difference}
        {scope === 'new' && uncompared > 0 && ` ${t('host.simNewHelp', { count: uncompared })}`}
      </p>
    </Section>
  );
}

function Freshness(props: {
  pipelines: PipelineSummary[];
  pinned: Readonly<Record<string, string>>;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const rows = freshness(props.pipelines, props.pinned);
  return (
    <Section title={t('host.freshness')}>
      <p className="muted sec-help">{t('host.freshnessHelp')}</p>
      <div className="wrap">
        <table className="stack">
          <thead>
            <tr>
              <th scope="col">{t('host.scanner')}</th>
              <th scope="col">{t('host.inUse')}</th>
              <th scope="col">{t('host.approved')}</th>
              <th scope="col">{t('find.status')}</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(props.pinned).map(([tool, approved]) => {
              const used = [...new Set(rows.flatMap((r) => r.versions[tool] ?? []))].sort();
              const old = rows.filter((r) => r.outdated.includes(tool));
              return (
                <tr key={tool}>
                  <td>{tool.charAt(0).toUpperCase() + tool.slice(1)}</td>
                  <td className="num" data-l={t('host.inUse')}>
                    {used.length === 0 ? '-' : used.join(', ')}
                  </td>
                  <td className="num" data-l={t('host.approved')}>
                    {approved}
                  </td>
                  <td>
                    {used.length === 0 && <span className="muted">{t('host.notRun')}</span>}
                    {used.length > 0 && old.length === 0 && (
                      <Badge tone="ok" icon="check">
                        {t('host.upToDate')}
                      </Badge>
                    )}
                    {old.length > 0 && (
                      <Badge tone="warn" icon="warn">
                        {t('host.update', { list: format.list(old.map((r) => r.definitionName)) })}
                      </Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Learning(props: { pipelines: PipelineSummary[] }): ReactElement {
  const { t } = useTranslation();
  const entries = topCwes(props.pipelines, 6);
  return (
    <Section title={t('host.learn')}>
      <p className="muted sec-help">
        {t(entries.length === 0 ? 'host.learnNone' : 'host.learnHelp')}
      </p>
      <ol className="fix">
        {entries.map((e) => (
          <li key={e.id}>
            <a href={e.mitreUrl} target="_blank" rel="noopener noreferrer">
              {e.name}
            </a>
            <span className="n">
              {e.findings}
              <small>{t('unit.pipeline', { count: e.pipelines })}</small>
            </span>
            <span className="muted">
              {e.id}
              {e.owaspUrl !== undefined && (
                <>
                  {', '}
                  <a href={e.owaspUrl} target="_blank" rel="noopener noreferrer">
                    {t('host.guide')}
                  </a>
                </>
              )}
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}
