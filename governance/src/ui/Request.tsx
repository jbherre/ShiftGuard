import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApprovalSteps,
  DecisionPanel,
  Done,
  DraftFacts,
  Loading,
  Note,
  PhaseBadge,
  RequestHistory,
  Section,
  SeverityLabel,
  StateBox,
  shortTitle,
  stepsOf,
  type RequestChange,
} from '@shiftguard/design';
import { decideRequest, decideRevocation, revokeRequest } from '../actions.js';
import { historyOf } from '../events.js';
import { findingKey } from '../findings.js';
import { sameId } from '../ports.js';
import { actionsOf, canDecideRevocation, canRevoke, type RequestRecord } from '../registry.js';
import { PullLink, Title, useErrorText, useHub } from './parts.js';

export function RequestPage(props: {
  id: string;
  sent: 'submit' | 'resubmit' | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const { snapshot, go } = useHub();
  const record = snapshot.records.find((r) => r.file.id === props.id);
  const back = (
    <button
      type="button"
      className="btn sec sm"
      onClick={() => {
        go({ page: 'requests' });
      }}
    >
      {t('gov.back')}
    </button>
  );
  if (record === undefined) {
    return <StateBox level={1} icon="doc" title={t('req.error.not-found')} action={back} />;
  }
  return (
    <>
      <div>{back}</div>
      <OneRequest record={record} sent={props.sent} />
    </>
  );
}

function OneRequest(props: {
  record: RequestRecord;
  sent: 'submit' | 'resubmit' | undefined;
}): ReactElement {
  const { record, sent } = props;
  const { file, phase, pull, finding, request, stages, revocation } = record;
  const { id } = file;
  const { target } = request;
  const { t } = useTranslation();
  const say = useErrorText();
  const { backend, snapshot, reload, go, now } = useHub();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [done, setDone] = useState<{ text: string; times: number }>();
  const [history, setHistory] = useState<RequestChange[] | Error>();

  useEffect(() => {
    let current = true;
    historyOf(backend, snapshot, record)
      .catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))))
      .then((events) => {
        if (current) setHistory(events);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [backend, snapshot, record]);

  const run = async (act: () => Promise<void>, text: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await act();
      setDone((before) => ({ text, times: (before?.times ?? 0) + 1 }));
    } catch (e) {
      setDone(undefined);
      setError(e);
    }
    // Also after a refusal: something changed and the page has to show it.
    await reload();
    setBusy(false);
  };

  const events = Array.isArray(history) ? history : [];
  const at = (stage: string) =>
    events.findLast((e) => e.action === 'approve' && e.by === record.approvals.get(stage as 'risk'))
      ?.at ?? pull.closedAt;
  const steps = stepsOf(
    phase,
    stages.map((stage) => {
      const by = record.approvals.get(stage);
      return by === undefined ? { stage } : { stage, by, at: at(stage) };
    }),
    events,
  );
  const mine = sameId(pull.createdBy.id, snapshot.me.id);
  const actions = actionsOf(record, snapshot, now);
  const yours = actions.includes('approve');
  const pending = phase === 'pending-security' || phase === 'pending-risk';
  const canFix = mine && phase === 'changes-requested' && finding !== undefined;
  const asked = events.findLast((e) => e.action === 'request-changes' || e.action === 'reject');
  const live = phase === 'approved' || phase === 'expiring-soon';
  const canRenew = finding !== undefined && (phase === 'expiring-soon' || phase === 'expired');
  const governed = snapshot.pipelines.some(
    (p) => p.governed && p.repository?.toLowerCase() === target.repository.toLowerCase(),
  );
  const status = finding === undefined ? 'gone' : finding.active ? 'active' : 'suppressed';
  const doneText = done?.text ?? (sent !== undefined ? t(`gov.done.${sent}`, { id }) : undefined);

  return (
    <>
      <div className="stackup">
        <Title>{shortTitle((finding?.target ?? target).title)}</Title>
        <p className="scan">
          <b>{id}</b>
          <PhaseBadge phase={phase} />
          <SeverityLabel severity={finding?.target.severity ?? target.severity} />
          <PullLink id={pull.id} />
        </p>
      </div>
      {live && record.untrusted && <Note tone="bad">{t('gov.untrusted')}</Note>}
      {pending && record.extra && <Note tone="bad">{t('gov.extra')}</Note>}
      {pending && record.misleading && <Note tone="bad">{t('gov.misleading')}</Note>}
      {pending && record.doubtful && <Note>{t('gov.doubtful')}</Note>}
      {record.completing && <Note>{t('gov.completing')}</Note>}
      <div className="two">
        <div className="parts">
          <Section title={t('req.request')}>
            <DraftFacts draft={file.draft}>
              {record.renewals > 0 && (
                <>
                  <dt>{t('req.renewal')}</dt>
                  <dd>{t('req.renewals', { n: record.renewals })}</dd>
                </>
              )}
            </DraftFacts>
          </Section>
          <Section title={t('req.finding')}>
            <dl className="facts long">
              <dt>{t('sev.label')}</dt>
              <dd>
                <SeverityLabel severity={target.severity} />
              </dd>
              <dt>{t('gov.rule')}</dt>
              <dd>
                <code translate="no">
                  {target.tool} {target.ruleId}
                </code>
              </dd>
              {target.file !== undefined && (
                <>
                  <dt>{t('detail.where')}</dt>
                  <dd>
                    <code translate="no">{target.file}</code>
                  </dd>
                </>
              )}
              <dt>{t('req.now')}</dt>
              <dd>{t(`req.nowIs.${status}`)}</dd>
              {live && !record.untrusted && (
                <>
                  <dt>{t('gov.status')}</dt>
                  <dd>
                    {finding?.exceptionId === id
                      ? t('gov.applied')
                      : t(governed ? 'gov.notApplied' : 'gov.notGoverned')}
                  </dd>
                </>
              )}
            </dl>
            {pending && finding !== undefined && finding.target.severity !== target.severity && (
              <Note>
                {t('req.severityChanged', {
                  from: t(`sev.${target.severity}`),
                  to: t(`sev.${finding.target.severity}`),
                })}
              </Note>
            )}
          </Section>
        </div>
        <div className="parts">
          <Section title={t('req.approvals')}>
            <ApprovalSteps
              requester={pull.createdBy.name}
              mine={mine}
              createdAt={pull.createdAt}
              steps={steps}
              yours={yours}
              fresh={done !== undefined}
            />
          </Section>
          <div className="act">
            {doneText !== undefined && <Done key={done?.times ?? 0}>{doneText}</Done>}
            {error !== undefined && (
              <Note tone="bad" alert>
                <b>{t('req.errorTitle')}.</b> {say(error)}
              </Note>
            )}
            {mine && pending && <p className="muted">{t('req.ownNote')}</p>}
            {canFix && (
              <>
                {asked?.comment !== undefined && (
                  <Note>
                    <b>{t('req.askedToChange')}</b>
                    <p className="said">{asked.comment}</p>
                  </Note>
                )}
                <div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      go({ page: 'again', id });
                    }}
                  >
                    {t('req.fix')}
                  </button>
                </div>
              </>
            )}
            {canRenew && (
              <div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    go({ page: 'new', finding: findingKey(target) });
                  }}
                >
                  {t('req.again')}
                </button>
              </div>
            )}
            {actions.length > 0 && (
              <Section
                title={t(actions.every((a) => a === 'withdraw') ? 'req.notNeeded' : 'req.decision')}
              >
                <DecisionPanel
                  key={done?.times ?? 0}
                  id={id}
                  actions={actions}
                  pending={busy}
                  onDecide={(action, comment) => {
                    if (action === 'revoke') return;
                    const more = action === 'approve' && steps.filter((s) => !s.by).length > 1;
                    void run(
                      () => decideRequest(backend, snapshot, record, action, comment, new Date()),
                      t(
                        action === 'approve' && !more
                          ? 'gov.done.approve'
                          : `req.done.${more ? 'approveFirst' : (action as 'reject')}`,
                      ),
                    );
                  }}
                />
              </Section>
            )}
            {revocation !== undefined && (
              <Section
                title={t('gov.revocationTitle')}
                extra={<PullLink id={revocation.pull.id} />}
              >
                <p>{t('gov.revocationOpen', { name: revocation.pull.createdBy.name })}</p>
                <p className="said">{revocation.reason === '' ? '-' : revocation.reason}</p>
                {revocation.extra && <Note tone="bad">{t('gov.extra')}</Note>}
                {canDecideRevocation(record, snapshot) && (
                  <DecisionPanel
                    id={id}
                    actions={revocation.extra ? ['reject'] : ['approve', 'reject']}
                    pending={busy}
                    question={t('gov.revokeReject')}
                    onDecide={(action, comment = '') => {
                      const accept = action === 'approve';
                      void run(
                        () =>
                          decideRevocation(
                            backend,
                            snapshot,
                            record,
                            accept ? 'approve' : 'reject',
                            comment,
                          ),
                        t(`gov.done.${accept ? 'revocationApprove' : 'revocationReject'}`),
                      );
                    }}
                  />
                )}
              </Section>
            )}
            {canRevoke(record, snapshot) && (
              <Section title={t('gov.revokeTitle')}>
                <p>{t('gov.revokeHelp')}</p>
                <DecisionPanel
                  key={done?.times ?? 0}
                  id={id}
                  actions={['revoke']}
                  pending={busy}
                  question={t('gov.revokeSure', { id })}
                  onDecide={(_, reason = '') => {
                    void run(
                      () => revokeRequest(backend, snapshot, record, reason, new Date()),
                      t('gov.done.revoke'),
                    );
                  }}
                />
              </Section>
            )}
          </div>
        </div>
      </div>
      <Section title={t('req.history')}>
        {history === undefined ? (
          <Loading />
        ) : history instanceof Error ? (
          <Note tone="bad">{say(history)}</Note>
        ) : (
          <RequestHistory events={history} />
        )}
      </Section>
    </>
  );
}
