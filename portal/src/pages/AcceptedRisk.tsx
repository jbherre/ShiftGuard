import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DECISION_TARGET_DAYS,
  RISK_DAYS,
  RISK_WEIGHT,
  type AcceptedRisk,
} from '@shiftguard/core/accepted-risk';
import { Section, StateBox, Trend, shortTitle, useFormat } from '@shiftguard/design';
import { repositoryNames } from '../adapt.js';
import { acceptedRiskQuery, repositoriesQuery } from '../api.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { RepositoryLink } from './Overview.js';

export function AcceptedRiskPage(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useQuery(acceptedRiskQuery);
  const names = repositoryNames(useQuery(repositoriesQuery).data ?? []);
  const title = t('risk.title');
  const risk = query.data;
  if (risk === undefined) return <Waiting title={title} query={query} />;

  const { critical, high, medium, low } = RISK_WEIGHT;
  const ever = risk.trend.some((p) => Object.values(p.counts).some((n) => n > 0));
  return (
    <Page
      title={title}
      lead={
        <LeadRow title={t('risk.lead', { count: risk.debt, n: format.number(risk.debt) })}>
          {t('risk.help', {
            critical: format.number(critical),
            high: format.number(high),
            medium: format.number(medium),
            low: format.number(low),
          })}
        </LeadRow>
      }
    >
      {!ever && risk.decided === 0 ? (
        <StateBox icon="doc" title={t('risk.noneTitle')}>
          {t('risk.noneText')}
        </StateBox>
      ) : (
        <>
          <div className="two">
            <Trend
              points={risk.trend}
              title={t('risk.trend', { days: RISK_DAYS })}
              help={t('risk.trendHelp')}
              label="risk.trendLabel"
            />
            <Facts risk={risk} />
          </div>
          {risk.repositories.length > 0 && (
            <Section title={t('risk.repositories')}>
              <Ranking
                label={t('risk.repositories')}
                columns={[t('repo.name'), t('req.title'), t('risk.points')]}
                rows={risk.repositories.map((r) => [
                  <RepositoryLink
                    key="name"
                    id={r.repository}
                    name={names.get(r.repository) ?? r.repository}
                  />,
                  format.number(r.count),
                  format.number(r.debt),
                ])}
              />
            </Section>
          )}
          {risk.falsePositives.length > 0 && (
            <Section title={t('risk.rules')} help={t('risk.rulesHelp')}>
              <Ranking
                label={t('risk.rules')}
                columns={[t('risk.rule'), t('detail.exTypes.false-positive')]}
                rows={risk.falsePositives.map((r) => [
                  <span key="rule">
                    {shortTitle(r.title)}
                    <small translate="no">{r.ruleId}</small>
                  </span>,
                  format.number(r.count),
                ])}
              />
            </Section>
          )}
        </>
      )}
      <p>
        <Link to="/requests">{t('risk.back')}</Link>
      </p>
    </Page>
  );
}

function Facts(props: { risk: AcceptedRisk }): ReactElement {
  const { risk } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const total = Object.values(risk.active).reduce((sum, n) => sum + n, 0);
  const days = (n: number | undefined) =>
    n === undefined ? t('risk.noData') : t('unit.day', { count: Math.round(n * 10) / 10 });
  const facts: [string, ReactNode][] = [
    [t('risk.active'), format.number(total)],
    ...(['false-positive', 'remediation-pending', 'risk-acceptance'] as const).map(
      (type): [string, string] => [t(`detail.exTypes.${type}`), format.number(risk.byType[type])],
    ),
    [
      t('risk.renewed'),
      total === 0
        ? t('risk.noData')
        : t('risk.of', { n: format.number(risk.renewed), total: format.number(total) }),
    ],
    [t('risk.age'), days(risk.ageP90Days === undefined ? undefined : Math.round(risk.ageP90Days))],
    [t('risk.decision'), days(risk.decisionDays)],
  ];
  return (
    <Section title={t('risk.today')}>
      <dl className="facts">
        {facts.map(([name, value]) => (
          <div key={name} className="fact">
            <dt>{name}</dt>
            <dd className="num">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">
        {t('risk.decisionHelp', { days: RISK_DAYS, target: DECISION_TARGET_DAYS })}
      </p>
    </Section>
  );
}

/** The first column says what; the others are numbers. */
function Ranking(props: {
  label: string;
  columns: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}): ReactElement {
  return (
    <div className="wrap">
      <table aria-label={props.label}>
        <thead>
          <tr>
            {props.columns.map((name, i) => (
              <th key={name} scope="col" className={i > 0 ? 'r' : undefined}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((cells, row) => (
            <tr key={row}>
              {cells.map((cell, i) => (
                <td key={i} className={i > 0 ? 'r num' : undefined}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
