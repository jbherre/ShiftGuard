import * as React from 'react';
import { Card } from 'azure-devops-ui/Card';
import { DropdownFilterBarItem } from 'azure-devops-ui/Dropdown';
import { FilterBar } from 'azure-devops-ui/FilterBar';
import { Status, Statuses, StatusSize } from 'azure-devops-ui/Status';
import { KeywordFilterBarItem } from 'azure-devops-ui/TextFilterBarItem';
import { DropdownMultiSelection } from 'azure-devops-ui/Utilities/DropdownSelection';
import { Filter, FILTER_CHANGE_EVENT } from 'azure-devops-ui/Utilities/Filter';
import { SeverityDonut, ToolBars } from './Charts.js';
import { FindingDetail } from './FindingDetail.js';
import { SeverityBadge } from './SeverityBadge.js';
import {
  applyFilter,
  countBySeverity,
  distinct,
  EMPTY_FILTER,
  findingStatus,
  sortFindings,
  type FindingFilter,
  type FindingStatus,
  type StatusFilter,
} from '../shared/filters.js';
import { SEVERITIES, type Report, type ReportFinding, type Severity } from '../shared/report.js';

const PAGE_SIZE = 200;

const GATE = {
  failed: { status: Statuses.Failed, label: 'Gate failed' },
  'passed-with-issues': { status: Statuses.Warning, label: 'Passed with issues' },
  passed: { status: Statuses.Success, label: 'Gate passed' },
} as const;

export function ShiftGuardView(props: { report: Report }): React.ReactElement {
  const { report } = props;
  const threshold = report.gate.threshold;
  const scope = report.gate.scope ?? 'all';
  const [criteria, setCriteria] = React.useState<FindingFilter>(EMPTY_FILTER);
  const [limit, setLimit] = React.useState(PAGE_SIZE);
  const [selected, setSelected] = React.useState<ReportFinding | undefined>(undefined);

  const filter = React.useMemo(() => new Filter(), []);
  const selections = React.useMemo(
    () => ({
      tool: new DropdownMultiSelection(),
      severity: new DropdownMultiSelection(),
      file: new DropdownMultiSelection(),
      status: new DropdownMultiSelection(),
    }),
    [],
  );

  React.useEffect(() => {
    const onChange = (): void => {
      setCriteria({
        keyword: filter.getFilterItemValue<string>('keyword') ?? '',
        tools: filter.getFilterItemValue<string[]>('tool') ?? [],
        severities: filter.getFilterItemValue<Severity[]>('severity') ?? [],
        files: filter.getFilterItemValue<string[]>('file') ?? [],
        statuses: filter.getFilterItemValue<StatusFilter[]>('status') ?? [],
      });
      setLimit(PAGE_SIZE);
    };
    filter.subscribe(onChange, FILTER_CHANGE_EVENT);
    return () => {
      filter.unsubscribe(onChange, FILTER_CHANGE_EVENT);
    };
  }, [filter]);

  const sorted = React.useMemo(() => sortFindings(report.findings), [report]);
  const visible = React.useMemo(
    () => applyFilter(sorted, criteria, threshold, scope),
    [sorted, criteria, threshold, scope],
  );
  const options = React.useMemo(
    () => ({
      tool: distinct(report.findings, (f) => f.tool),
      file: distinct(report.findings, (f) => f.file),
    }),
    [report],
  );
  const counts = React.useMemo(() => countBySeverity(report.findings), [report]);
  const byToolActive = React.useMemo(() => {
    const result: Record<string, number> = {};
    for (const t of report.tools) result[t.name] = 0;
    for (const f of report.findings) {
      if (f.suppression === undefined) result[f.tool] = (result[f.tool] ?? 0) + 1;
    }
    return result;
  }, [report]);

  const gate = GATE[report.gate.status];
  const failedTools = report.tools.filter((t) => t.status === 'failed');

  return (
    <div className="sg-root">
      <section className={`sg-gate sg-gate-${report.gate.status}`} aria-live="polite">
        <Status {...gate.status} size={StatusSize.l} />
        <div>
          <div className="sg-gate-title">{gate.label}</div>
          <div className="sg-muted">
            Policy <strong>{threshold === 'none' ? 'report only' : `fail on ${threshold}`}</strong>
            {' · '}
            {report.gate.blocking} blocking · {report.summary.active} active ·{' '}
            {report.summary.suppressed} suppressed · {report.summary.excluded} excluded
            {' · '}
            {report.policy.configFile ?? 'no shiftguard.yml (task inputs / defaults)'}
          </div>
          {report.comparison !== undefined && (
            <div className="sg-muted">
              vs <strong>{report.comparison.baseline.branch}</strong> (build{' '}
              {report.comparison.baseline.buildId}): {report.comparison.new} new (
              {report.comparison.newBlocking} at or above {threshold}) · {report.comparison.fixed}{' '}
              fixed
              {scope === 'new' ? ' · the gate blocks only new findings' : ''}
            </div>
          )}
        </div>
      </section>

      {failedTools.length > 0 && (
        <div className="sg-alert" role="alert">
          {failedTools.map((t) => (
            <div key={t.name}>
              <strong>{t.name}</strong> did not complete: {t.error ?? 'unknown error'}. The gate
              fails closed.
            </div>
          ))}
        </div>
      )}

      <div className="sg-overview">
        <div className="sg-cards">
          {SEVERITIES.map((s) => (
            <button
              key={s}
              type="button"
              className={`sg-card sg-card-${s}`}
              onClick={() => {
                selections.severity.select(SEVERITIES.indexOf(s));
                filter.setFilterItemState('severity', { value: [s] });
              }}
              aria-label={`${String(counts[s])} active ${s} findings, filter by ${s}`}
            >
              <span className="sg-card-count">{counts[s]}</span>
              <SeverityBadge severity={s} />
            </button>
          ))}
          <div className="sg-card sg-card-suppressed">
            <span className="sg-card-count">{report.summary.suppressed}</span>
            <span className="sg-muted">suppressed</span>
          </div>
        </div>
        <Card className="sg-charts" contentProps={{ className: 'sg-charts-content' }}>
          <SeverityDonut counts={counts} />
          <ToolBars byTool={byToolActive} />
        </Card>
      </div>

      <FilterBar filter={filter}>
        <KeywordFilterBarItem filterItemKey="keyword" placeholder="Rule, CVE, package or file" />
        <DropdownFilterBarItem
          filterItemKey="tool"
          filter={filter}
          items={options.tool.map((t) => ({ id: t, text: t }))}
          selection={selections.tool}
          placeholder="Tool"
        />
        <DropdownFilterBarItem
          filterItemKey="severity"
          filter={filter}
          items={SEVERITIES.map((s) => ({ id: s, text: s }))}
          selection={selections.severity}
          placeholder="Severity"
        />
        <DropdownFilterBarItem
          filterItemKey="file"
          filter={filter}
          items={options.file.map((f) => ({ id: f, text: f }))}
          selection={selections.file}
          placeholder="File"
          showFilterBox
        />
        <DropdownFilterBarItem
          filterItemKey="status"
          filter={filter}
          items={[
            { id: 'blocking', text: 'Blocking' },
            { id: 'active', text: 'Active, not blocking' },
            { id: 'suppressed', text: 'Suppressed' },
            ...(report.comparison === undefined
              ? []
              : [
                  {
                    id: 'new',
                    text: `New in this pull request (${String(report.comparison.new)})`,
                  },
                ]),
          ]}
          selection={selections.status}
          placeholder="Status"
        />
      </FilterBar>

      <Card className="sg-table-card" contentProps={{ contentPadding: false }}>
        {visible.length === 0 ? (
          <p className="sg-empty">
            {report.findings.length === 0
              ? 'No findings. Nice work.'
              : 'No findings match the filters.'}
          </p>
        ) : (
          <table className="sg-table">
            <caption className="sg-visually-hidden">
              {visible.length} of {report.findings.length} findings
            </caption>
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Rule</th>
                <th scope="col">Finding</th>
                <th scope="col">Location</th>
                <th scope="col">Tool</th>
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, limit).map((f) => (
                <FindingRow
                  key={f.fingerprint}
                  finding={f}
                  status={findingStatus(f, threshold, scope)}
                  onOpen={() => {
                    setSelected(f);
                  }}
                />
              ))}
            </tbody>
          </table>
        )}
        {visible.length > limit && (
          <div className="sg-more">
            <button
              type="button"
              className="sg-link-button"
              onClick={() => {
                setLimit(limit + PAGE_SIZE);
              }}
            >
              Show {Math.min(PAGE_SIZE, visible.length - limit)} more of {visible.length - limit}
            </button>
          </div>
        )}
      </Card>

      <ReportFooter report={report} />

      {selected !== undefined && (
        <FindingDetail
          finding={selected}
          threshold={threshold}
          scope={scope}
          onDismiss={() => {
            setSelected(undefined);
          }}
        />
      )}
    </div>
  );
}

function FindingRow(props: {
  finding: ReportFinding;
  status: FindingStatus;
  onOpen: () => void;
}): React.ReactElement {
  const f = props.finding;
  const suppressed = props.status === 'suppressed';
  const summary =
    f.package === undefined
      ? f.title
      : `${f.package.name} ${f.package.installedVersion ?? ''}${f.package.fixedVersion === undefined ? '' : ` → ${f.package.fixedVersion}`}`;
  return (
    <tr className={`sg-row sg-row-${props.status}`}>
      <td>
        <SeverityBadge severity={f.severity} muted={suppressed} />
        {props.status === 'blocking' && <span className="sg-blocking-tag">blocking</span>}
        {f.introduced === true && <span className="sg-new-tag">new</span>}
      </td>
      <td>
        <button type="button" className="sg-link-button sg-rule" onClick={props.onOpen}>
          {f.ruleId}
        </button>
      </td>
      <td className="sg-cell-title">
        {suppressed ? (
          <span className="sg-muted">
            suppressed · {f.suppression?.exceptionId ?? f.suppression?.type} · expires{' '}
            {f.suppression?.expires}
          </span>
        ) : (
          <>
            <span>{summary}</span>
            {f.package !== undefined && <span className="sg-muted"> · {f.title}</span>}
          </>
        )}
      </td>
      <td className="sg-cell-file">
        {f.file === undefined
          ? '—'
          : `${f.file}${f.startLine === undefined ? '' : `:${String(f.startLine)}`}`}
      </td>
      <td>{f.tool}</td>
    </tr>
  );
}

function ReportFooter(props: { report: Report }): React.ReactElement {
  const { report } = props;
  const exceptionsNeedingAttention = report.exceptions.filter((e) => e.status !== 'active');
  return (
    <div className="sg-footer">
      <Card titleProps={{ text: 'Scanners' }} className="sg-footer-card">
        <ul className="sg-list">
          {report.tools.map((t) => (
            <li key={t.name} className={t.status === 'skipped' ? 'sg-muted' : undefined}>
              <strong>{t.name}</strong>{' '}
              {t.status === 'skipped' ? (
                <>· skipped · {t.reason ?? 'nothing to scan'}</>
              ) : (
                <>
                  {t.version ?? ''} · {t.status} · {t.findings} findings ·{' '}
                  {(t.durationMs / 1000).toFixed(1)} s
                </>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Card titleProps={{ text: 'Exceptions' }} className="sg-footer-card">
        {report.exceptions.length === 0 ? (
          <p className="sg-muted">No exceptions in the policy.</p>
        ) : (
          <ul className="sg-list">
            {report.exceptions.map((e) => (
              <li key={e.index}>
                <strong>{e.id ?? `entry #${String(e.index + 1)}`}</strong> · {e.status}
                {e.status === 'active' || e.status === 'expiring-soon'
                  ? ` · ${String(e.daysLeft)} days left`
                  : ''}{' '}
                · {e.suppressed.length} suppressed
                {e.problems.map((p) => (
                  <div key={p} className="sg-muted">
                    {p}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
        {exceptionsNeedingAttention.length > 0 && (
          <p className="sg-muted">
            {exceptionsNeedingAttention.length} exception(s) need attention.
          </p>
        )}
      </Card>
      {report.warnings.length > 0 && (
        <Card titleProps={{ text: 'Warnings' }} className="sg-footer-card">
          <ul className="sg-list">
            {report.warnings.slice(0, 50).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
