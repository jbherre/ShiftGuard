import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { CONFIG_FILE, CONFIG_REPOSITORY, type GovernanceConfig } from '@shiftguard/core/governance';
import {
  Badge,
  CopyBlock,
  Done,
  Icon,
  Loading,
  Note,
  Section,
  Select,
  StateBox,
  useFormat,
} from '@shiftguard/design';
import type { Team } from '../ports.js';
import { CHECKS, createMissing, health, initialize, type Health } from '../setup.js';
import { Page, useErrorText, useHub } from './parts.js';
import { Transfer } from './Transfer.js';

const YAML = `resources:
  repositories:
    - repository: shiftguard-config
      type: git
      name: shiftguard-config

jobs:
  - job: security
    uses:
      repositories: [shiftguard-config]
    steps:
      - task: ShiftGuard@1
        inputs:
          governance: azure-devops`;

export function SetupPage(): ReactElement {
  const { t } = useTranslation();
  const { backend, snapshot, reload } = useHub();
  const [created, setCreated] = useState(false);
  const { setup, config } = snapshot;
  const connected = snapshot.pipelines.some((p) => p.governed);
  const step =
    setup === 'no-repository'
      ? 0
      : setup === 'not-configured'
        ? 1
        : setup === 'ready' && !connected
          ? 2
          : undefined;
  return (
    <Page title={t('host.nav.setup')} help={<p>{t('gov.setupHelp')}</p>}>
      {setup !== 'bad-config' && step !== undefined && <Steps current={step} />}
      {created && <Done>{t('gov.created')}</Done>}
      {setup === 'no-repository' && (
        <StateBox
          icon="doc"
          title={t('gov.noRepoTitle')}
          action={
            <span className="d-act">
              <a
                className="btn sm"
                href={backend.reposUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('gov.noRepoOpen')}
              </a>
              <button type="button" className="btn sec sm" onClick={() => void reload()}>
                {t('gov.noRepoDone')}
              </button>
            </span>
          }
        >
          {t('gov.noRepo')} <code translate="no">{CONFIG_REPOSITORY}</code>. {t('gov.noRepoWhy')}
        </StateBox>
      )}
      {setup === 'bad-config' && (
        <Note tone="bad">{t('gov.badConfig', { file: CONFIG_FILE })}</Note>
      )}
      {setup === 'not-configured' && (
        <Wizard
          onCreated={() => {
            setCreated(true);
          }}
        />
      )}
      {config !== undefined && (
        <>
          <Approvers config={config} />
          <Protection config={config} />
          <Pipelines />
          <Transfer />
        </>
      )}
    </Page>
  );
}

const STEPS = ['repository', 'teams', 'pipelines'] as const;

/** Where the person is and what is left, until the first pipeline uses the exceptions. */
function Steps(props: { current: number }): ReactElement {
  const { t } = useTranslation();
  return (
    <ol className="g-steps" aria-label={t('gov.steps.label')}>
      {STEPS.map((step, i) => (
        <li
          key={step}
          className={i < props.current ? 'done' : undefined}
          aria-current={i === props.current ? 'step' : undefined}
        >
          <span className="n">{i < props.current ? <Icon name="check" /> : i + 1}</span>
          <span>
            <b>{t(`gov.steps.${step}`)}</b>
            <small>{t(`gov.steps.${step}Help`)}</small>
            {i < props.current && <span className="vh">{t('gov.steps.done')}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Wizard(props: { onCreated: () => void }): ReactElement {
  const { t } = useTranslation();
  const say = useErrorText();
  const { backend, reload } = useHub();
  const [teams, setTeams] = useState<Team[]>();
  const [failed, setFailed] = useState<unknown>();
  const [security, setSecurity] = useState('');
  const [risk, setRisk] = useState('');
  const [floor, setFloor] = useState<'' | 'critical' | 'high' | 'medium'>('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    backend.teams().then(setTeams, setFailed);
  }, [backend]);

  if (teams === undefined) {
    return failed === undefined ? <Loading /> : <Note tone="bad">{say(failed)}</Note>;
  }
  const options = [['', t('gov.choose')], ...teams.map((x) => [x.id, x.name] as const)] as const;
  const a = teams.find((x) => x.id === security);
  const b = teams.find((x) => x.id === risk);
  const config: GovernanceConfig | undefined =
    a === undefined || b === undefined || a.id === b.id
      ? undefined
      : {
          schemaVersion: 1,
          governance: 'azure-devops',
          approvers: { security: a, risk: b },
          ...(floor === '' ? {} : { failOnSeverity: floor }),
        };
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setReview(false);
    };
  const create = async (wanted: GovernanceConfig) => {
    setBusy(true);
    setFailed(undefined);
    try {
      await initialize(backend, wanted);
      props.onCreated();
    } catch (error) {
      setFailed(error);
    }
    setBusy(false);
    await reload();
  };
  return (
    <div className="g-form">
      <Select
        label={t('gov.security')}
        value={security}
        options={options}
        onChange={change(setSecurity)}
      />
      <Select label={t('gov.risk')} value={risk} options={options} onChange={change(setRisk)} />
      {a !== undefined && a.id === b?.id && <Note alert>{t('gov.sameTeam')}</Note>}
      <div className="stackup">
        <Select
          label={t('gov.floor')}
          value={floor}
          options={[
            ['', t('gov.floorNone')],
            ...(['critical', 'high', 'medium'] as const).map(
              (s) => [s, t(`gov.floorLevel.${s}`)] as const,
            ),
          ]}
          onChange={change(setFloor)}
        />
        <p className="muted">{t('gov.floorHelp')}</p>
      </div>
      {!review && (
        <div>
          <button
            type="button"
            className="btn"
            disabled={config === undefined}
            onClick={() => {
              setReview(true);
            }}
          >
            {t('gov.review')}
          </button>
        </div>
      )}
      {review && config !== undefined && (
        <section className="stackup" aria-live="polite">
          <h2>{t('gov.willTitle')}</h2>
          <p>{t('gov.willFiles', { name: CONFIG_REPOSITORY })}</p>
          <p>{t('gov.willPolicies')}</p>
          <ul className="g-plain">
            {CHECKS.map((c) => (
              <li key={c}>{t(`gov.checks.${c}`, { name: nameFor(c, config) })}</li>
            ))}
          </ul>
          <div>
            <button
              type="button"
              className="btn"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) void create(config);
              }}
            >
              {t(busy ? 'gov.creating' : 'gov.create')}
            </button>
          </div>
        </section>
      )}
      {failed !== undefined && (
        <Note tone="bad" alert>
          {t('gov.setupFailed', { error: say(failed), name: CONFIG_REPOSITORY })}
        </Note>
      )}
    </div>
  );
}

const nameFor = (check: string, { approvers }: GovernanceConfig) =>
  check === 'risk' ? approvers.risk.name : approvers.security.name;

function Approvers(props: { config: GovernanceConfig }): ReactElement {
  const { t } = useTranslation();
  const { approvers, failOnSeverity } = props.config;
  return (
    <Section title={t('gov.who2')}>
      <div className="stackup">
        <dl className="facts long">
          <dt>{t('role.SecurityApprover')}</dt>
          <dd>{approvers.security.name}</dd>
          <dt>{t('role.RiskOwner')}</dt>
          <dd>{approvers.risk.name}</dd>
          <dt>{t('gov.floor')}</dt>
          <dd>
            {failOnSeverity === undefined
              ? t('gov.floorNone')
              : t(`gov.floorLevel.${failOnSeverity}`)}
          </dd>
        </dl>
        <p className="muted">{t('gov.whoChange')}</p>
      </div>
    </Section>
  );
}

const TONES = {
  ok: ['ok', 'check'],
  weak: ['warn', 'warn'],
  missing: ['fail', 'x'],
} as const;

function Protection(props: { config: GovernanceConfig }): ReactElement {
  const { config } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const say = useErrorText();
  const { backend } = useHub();
  const [state, setState] = useState<Health>();
  const [failed, setFailed] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const check = useCallback(
    () => health(backend, config).then(setState, setFailed),
    [backend, config],
  );
  useEffect(() => {
    void check();
  }, [check]);
  const fix = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      await createMissing(backend, config);
    } catch (error) {
      setFailed(error);
    }
    await check();
    setBusy(false);
  };
  return (
    <Section title={t('gov.checkTitle')} help={t('gov.checkHelp')}>
      <div className="stackup">
        {state === undefined && failed === undefined && <Loading />}
        {state !== undefined && (
          <>
            <ul className="g-list">
              {CHECKS.map((c) => {
                const [tone, icon] = TONES[state.policies[c]];
                return (
                  <li key={c}>
                    <Badge tone={tone} icon={icon}>
                      {t(`gov.result.${state.policies[c]}`)}
                    </Badge>
                    <span>{t(`gov.checks.${c}`, { name: nameFor(c, config) })}</span>
                  </li>
                );
              })}
            </ul>
            {state.overlap.length > 0 && (
              <Note>{t('gov.overlap', { list: format.list(state.overlap) })}</Note>
            )}
            {state.empty.map((stage) => (
              <Note key={stage} tone="bad">
                {t('gov.emptyTeam', { name: config.approvers[stage].name })}
              </Note>
            ))}
            {CHECKS.some((c) => state.policies[c] !== 'ok') && (
              <>
                <p>{t('gov.fixHelp')}</p>
                <div>
                  <button
                    type="button"
                    className="btn"
                    aria-disabled={busy}
                    onClick={() => {
                      if (!busy) void fix();
                    }}
                  >
                    {t(busy ? 'gov.creating' : 'gov.fix')}
                  </button>
                </div>
              </>
            )}
            <p className="muted">{t('gov.bypassHelp')}</p>
          </>
        )}
        {failed !== undefined && (
          <Note tone="bad" alert>
            {say(failed)}
          </Note>
        )}
      </div>
    </Section>
  );
}

function Pipelines(): ReactElement {
  const { t } = useTranslation();
  const { pipelines } = useHub().snapshot;
  return (
    <Section title={t('gov.pipelines')} help={t('gov.pipelinesHelp')}>
      {pipelines.length === 0 ? (
        <StateBox icon="pipe" title={t('gov.noReports')}>
          {t('gov.noReportsText')}
        </StateBox>
      ) : (
        <div className="stackup">
          <ul className="g-list">
            {pipelines.map((p) => (
              <li key={p.id}>
                {p.governed ? (
                  <Badge tone="ok" icon="check">
                    {t('gov.governed')}
                  </Badge>
                ) : (
                  <Badge tone="warn" icon="warn">
                    {t(p.repository === undefined ? 'gov.oldTask' : 'gov.ungoverned')}
                  </Badge>
                )}
                {p.url === undefined ? (
                  <span>{p.name}</span>
                ) : (
                  <a href={p.url} target="_blank" rel="noopener noreferrer">
                    {p.name}
                  </a>
                )}
              </li>
            ))}
          </ul>
          {pipelines.some((p) => !p.governed) && (
            <div>
              <p>{t('gov.addYaml')}</p>
              <CopyBlock text={YAML} label="azure-pipelines.yml" />
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
