import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SEVERITIES, safeHttpsUrl, type Severity } from '@shiftguard/core/report-schema';
import { daysUntil, useFormat } from '../format.js';
import { shortTitle, type FindingView, type FixGroup } from '../gate.js';
import { useFixText } from './Gate.js';
import { Icon } from './Icon.js';
import { Badge, SeverityLabel, SeverityMark } from './Severity.js';

/** How a finding opens: a link in the portal, a button inside Azure DevOps. */
export type OpenFinding = (finding: FindingView, title: ReactNode) => ReactNode;

export function Due(props: { finding: FindingView; now?: Date }): ReactElement {
  const { finding: f, now = new Date() } = props;
  const { t } = useTranslation();
  const format = useFormat();
  if (f.status === 'fixed') {
    return (
      <span className="muted">
        {f.fixedAt === undefined
          ? t('gate.fixed')
          : t('due.fixed', { date: format.date(f.fixedAt) })}
      </span>
    );
  }
  if (f.status === 'suppressed') {
    return (
      <span className="muted">
        {f.exceptionUntil === undefined
          ? t('due.exceptedShort')
          : t('due.excepted', { date: format.date(f.exceptionUntil) })}
      </span>
    );
  }
  if (f.dueAt === undefined) return <span className="muted">{t('due.none')}</span>;
  const left = daysUntil(f.dueAt, now);
  if (left < 0) {
    return (
      <span className="st fail">{t('due.late', { days: t('unit.day', { count: -left }) })}</span>
    );
  }
  if (left === 0) return <span className="st warn">{t('due.today')}</span>;
  return <>{t('due.left', { count: left })}</>;
}

export interface TableOptions {
  open: OpenFinding;
  /** Which column says where it comes from. */
  repository?: boolean;
  due?: boolean;
  /** Inside a group its package or file is already in the heading. */
  grouped?: boolean;
}

export function FindingsTable(
  props: TableOptions & { findings: readonly FindingView[]; label: string },
): ReactElement {
  const { grouped = false, repository = false, due = false } = props;
  const { t } = useTranslation();
  return (
    <div className="wrap">
      <table className="stack t-find" aria-label={props.label}>
        <thead>
          <tr>
            <th scope="col">{t('sev.label')}</th>
            <th scope="col">{t('find.finding')}</th>
            {!grouped && <th scope="col">{t('find.location')}</th>}
            {repository && !grouped && <th scope="col">{t('repo.name')}</th>}
            {due && <th scope="col">{t('find.due')}</th>}
          </tr>
        </thead>
        <tbody>
          {props.findings.map((f) => (
            <tr key={f.id} className={f.status === 'active' ? undefined : 'supp'}>
              <td>
                <SeverityLabel severity={f.severity} />
              </td>
              <td>
                {props.open(f, shortTitle(f.title, f.packageName))}
                {f.introduced === true && <span className="new">{t('find.new')}</span>}
                <small>
                  {f.packageName !== undefined &&
                    !grouped &&
                    `${f.packageName} ${f.installedVersion ?? ''}, `}
                  <span translate="no">{f.ruleId}</span>
                  {grouped &&
                    f.packageName === undefined &&
                    f.startLine !== undefined &&
                    t('find.line', { n: f.startLine })}
                  {!due && f.status === 'suppressed' && (
                    <>
                      {', '}
                      <Due finding={f} />
                    </>
                  )}
                </small>
              </td>
              {!grouped && (
                <td data-l={t('find.location')}>
                  <Location finding={f} />
                </td>
              )}
              {repository && !grouped && <td data-l={t('repo.name')}>{f.repository}</td>}
              {due && (
                <td data-l={t('find.due')}>
                  <Due finding={f} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Location(props: { finding: FindingView }): ReactElement {
  const { t } = useTranslation();
  const { file, startLine, codeUrl } = props.finding;
  const url = safeHttpsUrl(codeUrl);
  if (file === undefined) return <span className="muted">-</span>;
  const place = (
    <code translate="no">
      {file}
      {startLine === undefined ? '' : `:${String(startLine)}`}
    </code>
  );
  if (url === undefined) return place;
  return (
    <a className="code" href={url} target="_blank" rel="noopener noreferrer">
      {place} <Icon name="link" />
      <span className="vh">{t('repo.openCode')}</span>
    </a>
  );
}

/** Findings grouped by the change that closes them; the first group starts open. */
export function FixGroups(
  props: Omit<TableOptions, 'grouped'> & { groups: readonly FixGroup[] },
): ReactElement {
  const { t } = useTranslation();
  const text = useFixText();
  const { groups, repository = false } = props;
  return (
    <div className="groups">
      {groups.map((g, i) => {
        const where = repository ? g.items[0]?.repository : undefined;
        return (
          <details key={g.fix.key} open={i === 0 || groups.length < 3}>
            <summary>
              <Icon name="chev" className="chev" />
              <span className="g-t">
                <b>{text.title(g.fix)}</b>
                <small>
                  {text.detail(g.fix)}
                  {where !== undefined && `, ${where}`}
                </small>
              </span>
              <span className="g-c">
                {SEVERITIES.filter((s) => g.bySeverity[s] > 0).map((s) => (
                  <span key={s} className="sev num">
                    <SeverityMark severity={s} />
                    <span aria-hidden="true">{g.bySeverity[s]}</span>
                    <span className="vh">{t(`sev.count.${s}`, { count: g.bySeverity[s] })}</span>
                  </span>
                ))}
              </span>
              <span className="g-b">
                {g.blocking > 0 ? (
                  <Badge tone="fail" icon="stop">
                    {t('find.stopsN', { n: g.blocking })}
                  </Badge>
                ) : (
                  <span className="muted">{t('find.onlyWarnings')}</span>
                )}
              </span>
            </summary>
            <FindingsTable {...props} grouped findings={g.items} label={text.title(g.fix)} />
            {g.total > g.items.length && (
              <p className="muted">{t('find.inGroup', { n: g.items.length })}</p>
            )}
          </details>
        );
      })}
    </div>
  );
}

export interface Filters {
  q: string;
  severity: Severity[];
  tool: string;
  repository: string;
  status: 'active' | 'suppressed' | 'fixed' | 'new' | 'all';
  group: 'fix' | 'none';
}
export const NO_FILTERS: Filters = {
  q: '',
  severity: [],
  tool: '',
  repository: '',
  status: 'active',
  group: 'fix',
};

/** Grouping is a way to look, not a filter: it does not hide anything. */
export const isFiltered = (f: Filters): boolean =>
  f.q !== '' ||
  f.severity.length > 0 ||
  f.tool !== '' ||
  f.repository !== '' ||
  f.status !== 'active';

export function FilterBar(props: {
  value: Filters;
  onChange: (change: Partial<Filters>) => void;
  tools: readonly string[];
  repositories?: readonly { id: string; name: string }[];
  statuses: readonly Filters['status'][];
}): ReactElement {
  const { value, onChange } = props;
  const { t } = useTranslation();
  // Typing is immediate here even if the owner waits before searching.
  const [text, setText] = useState(value.q);
  const [from, setFrom] = useState(value.q);
  if (from !== value.q) {
    setFrom(value.q);
    // Only when it changed elsewhere ("clear filters", Back): never while it catches up.
    if (value.q !== text.trim()) setText(value.q);
  }
  const statusText = {
    active: t('find.active'),
    suppressed: t('find.excepted'),
    fixed: t('find.fixed'),
    new: t('find.onlyNew'),
    all: t('find.everything'),
  };
  const toolName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
  return (
    <div className="filters" role="search">
      <label className="f search">
        {t('find.search')}
        <input
          type="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          placeholder={t('find.placeholder')}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange({ q: e.target.value.trim() });
          }}
        />
      </label>
      <fieldset className="togs">
        <legend className="vh">{t('sev.label')}</legend>
        {SEVERITIES.filter((s) => s !== 'info').map((s) => (
          <label key={s} className="tog">
            <input
              type="checkbox"
              checked={value.severity.includes(s)}
              onChange={(e) => {
                onChange({
                  severity: SEVERITIES.filter((x) =>
                    x === s ? e.target.checked : value.severity.includes(x),
                  ),
                });
              }}
            />
            <span>
              <SeverityMark severity={s} />
              {t(`sev.${s}`)}
            </span>
          </label>
        ))}
      </fieldset>
      {props.repositories !== undefined && (
        <Select
          label={t('repo.name')}
          value={value.repository}
          options={[['', t('find.all')], ...props.repositories.map((p) => [p.id, p.name] as const)]}
          onChange={(repository) => {
            onChange({ repository });
          }}
        />
      )}
      <Select
        label={t('find.tool')}
        value={value.tool}
        options={[['', t('find.all')], ...props.tools.map((x) => [x, toolName(x)] as const)]}
        onChange={(tool) => {
          onChange({ tool });
        }}
      />
      <Select
        label={t('find.status')}
        value={value.status}
        options={props.statuses.map((s) => [s, statusText[s]] as const)}
        onChange={(status) => {
          onChange({ status });
        }}
      />
      <Select
        label={t('find.groupBy')}
        value={value.group}
        options={[
          ['fix', t('find.byFix')],
          ['none', t('find.byNone')],
        ]}
        onChange={(group) => {
          onChange({ group });
        }}
      />
    </div>
  );
}

export function Select<T extends string>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}): ReactElement {
  return (
    <label className="f">
      {props.label}
      <select
        value={props.value}
        onChange={(e) => {
          const picked = props.options[e.target.selectedIndex];
          if (picked !== undefined) props.onChange(picked[0]);
        }}
      >
        {props.options.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "131 findings, 99 stop a build" and how to go back to everything. */
export function ResultCount(props: {
  total: number;
  blocking: number;
  filtered: boolean;
  onClear: () => void;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="count">
      <p role="status">
        {t('unit.finding', { count: props.total })}
        {props.blocking > 0 && t('find.stopping', { count: props.blocking })}
      </p>
      {props.filtered && (
        <button type="button" className="btn link" onClick={props.onClear}>
          {t('find.clear')}
        </button>
      )}
    </div>
  );
}
