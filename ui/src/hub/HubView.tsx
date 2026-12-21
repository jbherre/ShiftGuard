import * as React from 'react';
import { Button } from 'azure-devops-ui/Button';
import { Card } from 'azure-devops-ui/Card';
import { Status, Statuses, StatusSize } from 'azure-devops-ui/Status';
import { Tab, TabBar, TabSize } from 'azure-devops-ui/Tabs';
import { SeverityBadge } from '../build-tab/SeverityBadge.js';
import {
  freshness,
  simulate,
  topCwes,
  trend,
  type PipelineSummary,
  type Scope,
  type Threshold,
} from '../shared/hub.js';
import { SEVERITIES, type Report } from '../shared/report.js';
import { TrendChart } from './TrendChart.js';

const GATE_STATUS = {
  failed: Statuses.Failed,
  'passed-with-issues': Statuses.Warning,
  passed: Statuses.Success,
} as const;

const GATE_LABEL: Record<Report['gate']['status'], string> = {
  failed: 'Failed',
  'passed-with-issues': 'Passed with issues',
  passed: 'Passed',
};

type TabId = 'overview' | 'trends' | 'simulator' | 'scanners' | 'training';

export interface HubProps {
  pipelines: PipelineSummary[];
  errors: string[];
  pinned: Readonly<Record<string, string>>;
  /** Queues the pipeline; resolves to the new run's link. */
  onQueue: (definitionId: number) => Promise<string | undefined>;
  onRefresh: () => void;
}

export function HubView(props: HubProps): React.ReactElement {
  const [tab, setTab] = React.useState<TabId>('overview');
  const { pipelines } = props;
  const failing = pipelines.filter((p) => p.latest.report.gate.status === 'failed').length;
  const blocking = pipelines.reduce((sum, p) => sum + p.latest.report.gate.blocking, 0);

  return (
    <div className="sg-root sg-hub">
      <header className="sg-hub-header">
        <div>
          <h1 className="sg-hub-title">ShiftGuard</h1>
          <div className="sg-muted">
            {pipelines.length} pipeline(s) with ShiftGuard · {failing} failing the gate · {blocking}{' '}
            blocking finding(s) · latest run of each pipeline, pull request validations excluded
          </div>
        </div>
        <Button text="Refresh" iconProps={{ iconName: 'Refresh' }} onClick={props.onRefresh} />
      </header>

      <TabBar
        selectedTabId={tab}
        onSelectedTabChanged={(id) => {
          setTab(id as TabId);
        }}
        tabSize={TabSize.Tall}
      >
        <Tab id="overview" name="Overview" />
        <Tab id="trends" name="Trends" />
        <Tab id="simulator" name="Policy simulator" />
        <Tab id="scanners" name="Scanners" />
        <Tab id="training" name="Training" />
      </TabBar>

      {props.errors.length > 0 && (
        <p className="sg-hub-warning" role="status">
          Some runs could not be read: {props.errors.slice(0, 3).join(' · ')}
          {props.errors.length > 3 ? ` and ${String(props.errors.length - 3)} more` : ''}
        </p>
      )}

      <div className="sg-hub-body">
        {tab === 'overview' && <Overview pipelines={pipelines} onQueue={props.onQueue} />}
        {tab === 'trends' && <Trends pipelines={pipelines} />}
        {tab === 'simulator' && <Simulator pipelines={pipelines} />}
        {tab === 'scanners' && <Scanners pipelines={pipelines} pinned={props.pinned} />}
        {tab === 'training' && <Training pipelines={pipelines} />}
      </div>
    </div>
  );
}

function Overview(props: {
  pipelines: PipelineSummary[];
  onQueue: HubProps['onQueue'];
}): React.ReactElement {
  return (
    <Card className="sg-table-card" contentProps={{ contentPadding: false }}>
      <div className="sg-hub-scroll">
        <table className="sg-table">
          <caption className="sg-visually-hidden">Latest ShiftGuard result per pipeline</caption>
          <thead>
            <tr>
              <th scope="col">Pipeline</th>
              <th scope="col">Gate</th>
              <th scope="col">Blocking</th>
              {SEVERITIES.slice(0, 4).map((s) => (
                <th key={s} scope="col">
                  <SeverityBadge severity={s} />
                </th>
              ))}
              <th scope="col">Last run</th>
              <th scope="col">
                <span className="sg-visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {props.pipelines.map((p) => (
              <OverviewRow key={p.definitionId} pipeline={p} onQueue={props.onQueue} />
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function OverviewRow(props: {
  pipeline: PipelineSummary;
  onQueue: HubProps['onQueue'];
}): React.ReactElement {
  const { latest } = props.pipeline;
  const { report } = latest;
  const [state, setState] = React.useState<
    | { kind: 'idle' }
    | { kind: 'confirm' }
    | { kind: 'queuing' }
    | { kind: 'queued'; url?: string }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });

  const queue = (): void => {
    setState({ kind: 'queuing' });
    props
      .onQueue(props.pipeline.definitionId)
      .then((url) => {
        setState(url === undefined ? { kind: 'queued' } : { kind: 'queued', url });
      })
      .catch((error: unknown) => {
        setState({
          kind: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
  };

  return (
    <tr>
      <td>
        <strong>{props.pipeline.definitionName}</strong>
        <div className="sg-muted">{latest.branch}</div>
      </td>
      <td>
        <span className="sg-hub-gate">
          <Status {...GATE_STATUS[report.gate.status]} size={StatusSize.m} />
          {GATE_LABEL[report.gate.status]}
        </span>
      </td>
      <td>{report.gate.blocking}</td>
      {SEVERITIES.slice(0, 4).map((s) => (
        <td key={s}>{report.summary.bySeverity[s]}</td>
      ))}
      <td>
        {latest.url === undefined ? (
          `#${latest.buildNumber}`
        ) : (
          <a href={latest.url} target="_blank" rel="noopener noreferrer">
            #{latest.buildNumber}
          </a>
        )}
        <div className="sg-muted">{latest.finishTime.slice(0, 16).replace('T', ' ')} UTC</div>
      </td>
      <td className="sg-hub-actions">
        {state.kind === 'idle' && (
          <Button
            text="Scan now"
            iconProps={{ iconName: 'Play' }}
            onClick={() => {
              setState({ kind: 'confirm' });
            }}
          />
        )}
        {state.kind === 'confirm' && (
          <span
            className="sg-hub-confirm"
            role="group"
            aria-label={`Queue ${props.pipeline.definitionName} on its default branch?`}
          >
            <span className="sg-muted">Default branch?</span>
            <Button text="Queue" primary onClick={queue} />
            <Button
              text="Cancel"
              onClick={() => {
                setState({ kind: 'idle' });
              }}
            />
          </span>
        )}
        {state.kind === 'queuing' && <span className="sg-muted">Queuing…</span>}
        {state.kind === 'queued' &&
          (state.url === undefined ? (
            <span>Queued</span>
          ) : (
            <a href={state.url} target="_blank" rel="noopener noreferrer">
              Queued: open the run
            </a>
          ))}
        {state.kind === 'error' && (
          <span className="sg-hub-error" role="alert">
            Could not queue: {state.message}
          </span>
        )}
      </td>
    </tr>
  );
}

function Trends(props: { pipelines: PipelineSummary[] }): React.ReactElement {
  const [selected, setSelected] = React.useState<number | 'all'>('all');
  const scope =
    selected === 'all'
      ? props.pipelines
      : props.pipelines.filter((p) => p.definitionId === selected);
  const points = trend(scope);
  return (
    <Card>
      <div className="sg-hub-card">
        <div className="sg-hub-toolbar">
          <label>
            Pipeline{' '}
            <select
              value={String(selected)}
              onChange={(e) => {
                setSelected(e.target.value === 'all' ? 'all' : Number(e.target.value));
              }}
            >
              <option value="all">All pipelines</option>
              {props.pipelines.map((p) => (
                <option key={p.definitionId} value={p.definitionId}>
                  {p.definitionName}
                </option>
              ))}
            </select>
          </label>
          <span className="sg-hub-legend">
            {SEVERITIES.slice(0, 4).map((s) => (
              <SeverityBadge key={s} severity={s} />
            ))}
          </span>
        </div>
        {points.length === 0 ? (
          <p className="sg-empty">No runs in the period.</p>
        ) : (
          <>
            <TrendChart points={points} />
            <div className="sg-hub-scroll">
              <table className="sg-table">
                <caption className="sg-visually-hidden">Active findings by day</caption>
                <thead>
                  <tr>
                    <th scope="col">Day</th>
                    {SEVERITIES.slice(0, 4).map((s) => (
                      <th key={s} scope="col">
                        {s}
                      </th>
                    ))}
                    <th scope="col">Blocking</th>
                  </tr>
                </thead>
                <tbody>
                  {[...points].reverse().map((p) => (
                    <tr key={p.day}>
                      <td>{p.day}</td>
                      {SEVERITIES.slice(0, 4).map((s) => (
                        <td key={s}>{p.counts[s]}</td>
                      ))}
                      <td>{p.blocking}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function Simulator(props: { pipelines: PipelineSummary[] }): React.ReactElement {
  const [threshold, setThreshold] = React.useState<Threshold>('high');
  const [scope, setScope] = React.useState<Scope>('all');
  const rows = simulate(props.pipelines, threshold, scope);
  const failingNow = rows.filter((r) => r.current.status === 'failed').length;
  const failingThen = rows.filter((r) => r.simulated.status === 'failed').length;
  const uncompared = rows.filter((r) => !r.compared).length;

  return (
    <Card>
      <div className="sg-hub-card">
        <p className="sg-muted">
          Re-evaluates the latest report of each pipeline with another policy, before you change it.
          Exceptions already approved stay applied.
        </p>
        <div className="sg-hub-toolbar">
          <label>
            Fail on{' '}
            <select
              value={threshold}
              onChange={(e) => {
                setThreshold(e.target.value as Threshold);
              }}
            >
              <option value="critical">critical</option>
              <option value="high">high or above</option>
              <option value="medium">medium or above</option>
              <option value="none">never (report only)</option>
            </select>
          </label>
          <label>
            Gate on{' '}
            <select
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as Scope);
              }}
            >
              <option value="all">all findings</option>
              <option value="new">only new findings (pull requests)</option>
            </select>
          </label>
        </div>
        <p className="sg-hub-result" role="status">
          <strong>{failingThen}</strong> of {rows.length} pipeline(s) would fail (today:{' '}
          {failingNow}
          ).
          {scope === 'new' && uncompared > 0
            ? ` ${String(uncompared)} report(s) have no pull request comparison, so all their findings count.`
            : ''}
        </p>
        <div className="sg-hub-scroll">
          <table className="sg-table">
            <caption className="sg-visually-hidden">Simulated gate per pipeline</caption>
            <thead>
              <tr>
                <th scope="col">Pipeline</th>
                <th scope="col">Today</th>
                <th scope="col">Simulated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.definitionId}>
                  <td>{r.definitionName}</td>
                  <td>
                    {GATE_LABEL[r.current.status]} ({r.current.blocking} blocking)
                  </td>
                  <td className={r.simulated.status === r.current.status ? '' : 'sg-hub-changed'}>
                    {GATE_LABEL[r.simulated.status]} ({r.simulated.blocking} blocking)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

function Scanners(props: {
  pipelines: PipelineSummary[];
  pinned: Readonly<Record<string, string>>;
}): React.ReactElement {
  const tools = Object.keys(props.pinned);
  const rows = freshness(props.pipelines, props.pinned);
  const outdated = rows.filter((r) => r.outdated.length > 0).length;
  return (
    <Card>
      <div className="sg-hub-card">
        <p className="sg-muted">
          Scanner versions in the latest run of each pipeline, against the versions pinned in the
          installed extension ({tools.map((t) => `${t} ${props.pinned[t] ?? ''}`).join(', ')}).
          Older versions mean the pipeline ran an older ShiftGuard task.
        </p>
        <p className="sg-hub-result" role="status">
          <strong>{outdated}</strong> pipeline(s) ran outdated scanners.
        </p>
        <div className="sg-hub-scroll">
          <table className="sg-table">
            <caption className="sg-visually-hidden">Scanner versions per pipeline</caption>
            <thead>
              <tr>
                <th scope="col">Pipeline</th>
                {tools.map((t) => (
                  <th key={t} scope="col">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.definitionId}>
                  <td>{r.definitionName}</td>
                  {tools.map((t) => (
                    <td key={t} className={r.outdated.includes(t) ? 'sg-hub-changed' : ''}>
                      {r.versions[t] ?? <span className="sg-muted">not run</span>}
                      {r.outdated.includes(t) ? ' (outdated)' : ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}

function Training(props: { pipelines: PipelineSummary[] }): React.ReactElement {
  const entries = topCwes(props.pipelines);
  return (
    <Card>
      <div className="sg-hub-card">
        <p className="sg-muted">
          The weaknesses (CWE) that appear most in this project, from code analysis findings. Each
          links to its MITRE definition and, when there is one, the OWASP Cheat Sheet on how to
          avoid it.
        </p>
        {entries.length === 0 ? (
          <p className="sg-empty">No findings with a CWE in the latest runs.</p>
        ) : (
          <div className="sg-hub-scroll">
            <table className="sg-table">
              <caption className="sg-visually-hidden">Most frequent weaknesses</caption>
              <thead>
                <tr>
                  <th scope="col">Weakness</th>
                  <th scope="col">Findings</th>
                  <th scope="col">Pipelines</th>
                  <th scope="col">Learn</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <strong>{e.id}</strong> {e.name === e.id ? '' : e.name}
                    </td>
                    <td>{e.findings}</td>
                    <td>{e.pipelines}</td>
                    <td>
                      <a href={e.mitreUrl} target="_blank" rel="noopener noreferrer">
                        MITRE
                      </a>
                      {e.owaspUrl !== undefined && (
                        <>
                          {' · '}
                          <a href={e.owaspUrl} target="_blank" rel="noopener noreferrer">
                            OWASP Cheat Sheet
                          </a>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
