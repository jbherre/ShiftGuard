import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Drawer,
  FilterBar,
  FindingBody,
  FindingsTable,
  FixGroups,
  HostFrame,
  Instrument,
  LaneName,
  NO_FILTERS,
  PageBody,
  ResultCount,
  Roll,
  Section,
  SeverityCounts,
  StateBox,
  TipLayer,
  isFiltered,
  remaining,
  useFormat,
  usePlan,
  type Filters,
  type OpenFinding,
} from '@shiftguard/design';
import { fixKey } from '@shiftguard/core/fixes';
import { distinct, exceptionSnippet } from '../shared/filters.js';
import { safeHttpsUrl, type Report, type ReportFinding } from '../shared/report.js';
import {
  buildLanes,
  filterFindings,
  groupFindings,
  policyOf,
  scannerFailed,
  toView,
} from '../shared/view.js';
import { SectionLink, type SectionLinks } from '../shared/section.js';

const PAGE = 100;
const name = (tool: string) => tool.charAt(0).toUpperCase() + tool.slice(1);

export function BuildView(props: {
  report: Report;
  /** The other scans of the same run, when there are several. */
  scans?: ReactNode;
  links?: SectionLinks | undefined;
}): ReactElement {
  const { report } = props;
  const { t, i18n } = useTranslation();
  const plan = usePlan();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [limit, setLimit] = useState(PAGE);
  const [opened, setOpened] = useState<string>();
  const [order, setOrder] = useState<readonly string[]>([]);

  const policy = policyOf(report);
  const { lanes, fixes } = useMemo(
    () => buildLanes(report, (n) => i18n.t('unit.rule', { count: n })),
    [report, i18n],
  );
  const found = useMemo(() => filterFindings(report, filters), [report, filters]);
  const groups = useMemo(
    () => (filters.group === 'fix' ? groupFindings(report, found) : []),
    [report, found, filters.group],
  );
  const views = found.map((f) => toView(f, policy));
  const shown = filters.group === 'fix' ? groups.flatMap((g) => g.items) : views;

  const open: OpenFinding = (finding, title) => (
    <button
      type="button"
      className="row"
      onClick={() => {
        setOrder(shown.map((f) => f.id));
        setOpened(finding.id);
      }}
    >
      {title}
    </button>
  );
  const change = (patch: Partial<Filters>) => {
    setFilters((now) => ({ ...now, ...patch }));
    setLimit(PAGE);
  };
  const clear = () => {
    setFilters((now) => ({ ...NO_FILTERS, group: now.group }));
  };

  const blocking = lanes.reduce((n, l) => n + remaining(l, plan.chosen).blocking, 0);
  const planned = plan.chosen.size > 0;
  const finding = report.findings.find((f) => f.fingerprint === opened);
  const index = opened === undefined ? -1 : order.indexOf(opened);

  return (
    <HostFrame
      end={
        <>
          {props.scans}
          {props.links !== undefined && (
            <SectionLink links={props.links} entry="overview" className="btn sec sm">
              {t('host.wholeProject')}
            </SectionLink>
          )}
        </>
      }
    >
      <PageBody
        lead={
          <>
            <h1>
              {report.gate.blocking === 0 ? (
                t(quietTitle(report))
              ) : (
                <>
                  <Roll value={blocking} />{' '}
                  {t(planned ? 'headline.buildIf' : 'headline.build', { count: blocking })}{' '}
                  {t('headline.thisBuild')}
                </>
              )}
            </h1>
            <ScanFacts report={report} />
            {scannerFailed(report) && <FailedScanners report={report} />}
            {lanes.length > 0 && (
              <Instrument
                lanes={lanes}
                fixes={fixes}
                plan={plan}
                help="helpFiles"
                entrance="build"
                name={(lane) => <LaneName lane={lane} />}
                onOpen={(cell, lane) => {
                  setOrder(lane.cells.map((c) => c.id));
                  setOpened(cell.id);
                }}
                legend={
                  <SeverityCounts
                    counts={report.summary.bySeverity}
                    render={(severity, content) => (
                      <button
                        type="button"
                        className="row"
                        onClick={() => {
                          change({ severity: [severity] });
                        }}
                      >
                        {content}
                      </button>
                    )}
                  />
                }
              />
            )}
          </>
        }
      >
        <Section title={t('host.findings')}>
          {report.findings.length === 0 ? (
            <StateBox icon="check" title={t('find.cleanTitle')}>
              {scannerFailed(report) ? undefined : t('find.cleanText')}
            </StateBox>
          ) : (
            <>
              <FilterBar
                value={filters}
                onChange={change}
                tools={distinct(report.findings, (f) => f.tool)}
                statuses={[
                  'active',
                  'suppressed',
                  ...(report.comparison === undefined ? [] : (['new'] as const)),
                  'all',
                ]}
              />
              <ResultCount
                total={found.length}
                blocking={views.filter((f) => f.blocks).length}
                filtered={isFiltered(filters)}
                onClear={clear}
              />
              {found.length === 0 && (
                <StateBox icon="find" title={t('find.noneTitle')}>
                  {t('find.noneText')}
                </StateBox>
              )}
              {found.length > 0 && filters.group === 'fix' && (
                <FixGroups groups={groups.slice(0, limit)} open={open} />
              )}
              {found.length > 0 && filters.group === 'none' && (
                <FindingsTable
                  findings={views.slice(0, limit)}
                  open={open}
                  label={t('host.findings')}
                />
              )}
              {(filters.group === 'fix' ? groups.length : views.length) > limit && (
                <div className="more">
                  <button
                    type="button"
                    className="btn sec"
                    onClick={() => {
                      setLimit(limit + PAGE);
                    }}
                  >
                    {t('find.more')}
                  </button>
                </div>
              )}
            </>
          )}
        </Section>
        <div className="two">
          <Exceptions report={report} />
          <Scanners report={report} />
        </div>
        {report.warnings.length > 0 && (
          <Section title={t('host.warnings')}>
            <ul className="list">
              {report.warnings.slice(0, 50).map((w, i) => (
                <li key={`${String(i)} ${w}`} lang="en">
                  {w}
                </li>
              ))}
            </ul>
          </Section>
        )}
      </PageBody>
      <Drawer
        className="host"
        open={finding !== undefined}
        label={finding === undefined ? t('find.finding') : finding.ruleId}
        title={finding === undefined ? '' : `${name(finding.tool)}, ${finding.ruleId}`}
        position={
          index === -1
            ? undefined
            : {
                index,
                total: order.length,
                onMove: (step) => {
                  setOpened(order[index + step]);
                },
              }
        }
        onClose={() => {
          setOpened(undefined);
        }}
      >
        {finding !== undefined && (
          <FindingBody
            finding={toView(finding, policy)}
            details={{
              // Without a package or a description, the message of the scanner is all there is.
              description: finding.description ?? finding.message,
              helpUri: finding.helpUri,
              cwe: finding.cwe,
              score: finding.score,
              fix: fixes.find((f) => f.key === keyOf(finding)),
            }}
          >
            <ExceptionPart key={finding.fingerprint} finding={finding} />
          </FindingBody>
        )}
      </Drawer>
      <TipLayer />
    </HostFrame>
  );
}

const keyOf = (f: ReportFinding) =>
  fixKey({
    ...f,
    packageName: f.package?.name,
    installedVersion: f.package?.installedVersion,
  });

/** The title when no finding stops the build: a failed scanner still does. */
function quietTitle(report: Report) {
  if (scannerFailed(report)) return 'host.closedTitle';
  return report.summary.active > 0 ? 'host.warnTitle' : 'host.passTitle';
}

function ScanFacts(props: { report: Report }): ReactElement {
  const { report } = props;
  const { t } = useTranslation();
  const { comparison } = report;
  return (
    <p className="scan">
      <span>
        {t('host.policy')} <b>{t(`host.policyLevel.${report.gate.threshold}`)}</b>
        {report.gate.scope === 'new' && `, ${t('host.scopeNew')}`}
      </span>
      {comparison !== undefined && (
        <span>
          {t('host.versus', {
            branch: comparison.baseline.branch,
            added: comparison.new,
            fixed: comparison.fixed,
          })}
        </span>
      )}
      <span>
        {t('host.exceptedN')} <b>{report.summary.suppressed}</b>
      </span>
      {report.summary.excluded > 0 && (
        <span>
          {t('host.excluded')} <b>{report.summary.excluded}</b>
        </span>
      )}
      <span>
        {t('host.config')} <b>{report.policy.configFile ?? t('host.noConfig')}</b>
      </span>
    </p>
  );
}

function FailedScanners(props: { report: Report }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="alert" role="alert">
      {props.report.tools
        .filter((tool) => tool.status === 'failed')
        .map((tool) => (
          <div key={tool.name}>
            <Badge tone="fail" icon="stop">
              {t('host.toolFailed', { tool: name(tool.name) })}
            </Badge>
            <p>{t('host.toolFailedHelp', { error: tool.error ?? '' })}</p>
          </div>
        ))}
    </div>
  );
}

function Scanners(props: { report: Report }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <Section title={t('host.scanners')}>
      <ul className="list">
        {props.report.tools.map((tool) => (
          <li key={tool.name}>
            <b>{name(tool.name)}</b> {tool.version}
            <small>
              {tool.status === 'skipped' &&
                t('host.skipped', { reason: tool.reason ?? t('host.nothingToScan') })}
              {tool.status === 'failed' && t('host.toolFailed', { tool: name(tool.name) })}
              {tool.status === 'succeeded' &&
                `${t('unit.finding', { count: tool.findings })}, ${format.number(Math.round(tool.durationMs / 100) / 10)} s`}
            </small>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const EXCEPTION_TONE = {
  active: ['ok', 'check'],
  'expiring-soon': ['warn', 'clock'],
  expired: ['fail', 'clock'],
  rejected: ['fail', 'x'],
  unused: ['off', 'doc'],
} as const;

function Exceptions(props: { report: Report }): ReactElement {
  const { t } = useTranslation();
  const { exceptions } = props.report;
  return (
    <Section title={t('host.exceptions')}>
      {exceptions.length === 0 ? (
        <p className="muted">{t('host.noExceptions')}</p>
      ) : (
        <ul className="list">
          {exceptions.map((e) => {
            const [tone, icon] = EXCEPTION_TONE[e.status];
            const running = e.status === 'active' || e.status === 'expiring-soon';
            return (
              <li key={e.index}>
                <b>{e.id ?? t('host.exceptionEntry', { n: e.index + 1 })}</b>{' '}
                <Badge tone={tone} icon={icon}>
                  {t(`host.exceptionStatus.${e.status}`)}
                </Badge>
                <small>
                  {running && `${t('host.daysLeft', { count: e.daysLeft })}, `}
                  {t('host.covers', { count: e.suppressed.length })}
                </small>
                {e.problems.map((p) => (
                  <small key={p} lang="en">
                    {p}
                  </small>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function ExceptionPart(props: { finding: ReportFinding }): ReactElement {
  const { finding } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const [copy, setCopy] = useState<'copied' | 'copyFailed'>();
  const { suppression: s } = finding;
  if (s !== undefined) {
    const ticket = safeHttpsUrl(s.ticket);
    return (
      <section>
        <h3>{t('detail.exception')}</h3>
        <dl className="facts">
          {s.exceptionId !== undefined && (
            <>
              <dt>ID</dt>
              <dd>{s.exceptionId}</dd>
            </>
          )}
          <dt>{t('detail.exType')}</dt>
          <dd>{t(`detail.exTypes.${s.type}`)}</dd>
          <dt>{t('detail.exReason')}</dt>
          <dd>{s.reason}</dd>
          <dt>{t('detail.exBy')}</dt>
          <dd>{s.approvedBy.join(', ')}</dd>
          <dt>{t('detail.exUntil')}</dt>
          <dd>{format.date(s.expires)}</dd>
          {ticket !== undefined && (
            <>
              <dt>{t('detail.exTicket')}</dt>
              <dd>
                <a href={ticket} target="_blank" rel="noopener noreferrer">
                  {ticket}
                </a>
              </dd>
            </>
          )}
        </dl>
      </section>
    );
  }
  const snippet = exceptionSnippet(finding, new Date());
  return (
    <section>
      <h3>{t('detail.request')}</h3>
      <p>{t('detail.requestHelp')}</p>
      <pre className="snippet" tabIndex={0} aria-label="YAML">
        {snippet}
      </pre>
      <button
        type="button"
        className="btn sec sm"
        onClick={() => {
          navigator.clipboard.writeText(snippet).then(
            () => {
              setCopy('copied');
            },
            () => {
              setCopy('copyFailed');
            },
          );
        }}
      >
        {t('detail.copy')}
      </button>{' '}
      <span role="status">{copy !== undefined && t(`detail.${copy}`)}</span>
    </section>
  );
}
