import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useSearch } from '@tanstack/react-router';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '@shiftguard/core/roles';
import {
  ApprovalSteps,
  DecisionPanel,
  Done,
  DraftFacts,
  Note,
  PhaseBadge,
  RequestHistory,
  Section,
  SeverityLabel,
  shortTitle,
  stepsOf,
  type Decision,
} from '@shiftguard/design';
import {
  ApiError,
  decideRequest,
  isReadOnly,
  meQuery,
  problemOf,
  refreshRequests,
  requestQuery,
  type Me,
  type RequestDetail,
} from '../api.js';
import { RepositoryName, SeeFinding } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { NotFound } from './Pipeline.js';

const GUIDES = 'https://github.com/jbherre/ShiftGuard/blob/main/docs/AWS';
const APPLY_GUIDE = { en: `${GUIDES}.md`, es: `${GUIDES}.es.md` };

export function RequestPage(): ReactElement | null {
  const { id } = useSearch({ from: '/request' });
  const { data: me } = useQuery(meQuery);
  const { t } = useTranslation();
  const query = useQuery(requestQuery(id));
  if (me == null) return null;
  if (query.error instanceof ApiError && [400, 404].includes(query.error.status)) {
    return <NotFound />;
  }
  if (query.data === undefined) {
    return <Waiting title={t('req.one')} query={query} failed={t('req.failedTitle')} />;
  }
  return <OneRequest key={id} me={me} request={query.data} />;
}

function OneRequest(props: { me: Me; request: RequestDetail }): ReactElement {
  const { me, request } = props;
  const { id, target, phase, finding } = request;
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { sent } = useLocation().state;
  // What this person has read: the page asks again on its own, and the text may be another.
  const [read, setRead] = useState(request.version);
  const changed = request.version > read;
  const [done, setDone] = useState<{ action: Decision; more: boolean; times: number }>();
  const decide = useMutation({
    mutationFn: (what: { action: Decision; comment: string | undefined }) =>
      decideRequest(me, { id, version: read, ...what }),
    onSuccess: async ({ state, version }, { action }) => {
      setRead(version);
      // Until the page shows the new state, the buttons stay busy.
      await refreshRequests(client);
      setDone({ action, more: state === 'pending-risk', times: (done?.times ?? 0) + 1 });
    },
    onError: async (error) => {
      const problem = problemOf(error);
      if (problem === 'csrf') await client.invalidateQueries({ queryKey: meQuery.queryKey });
      // A rule that did not hold means that something changed: the page shows it.
      else if (error instanceof ApiError && error.status < 500) await refreshRequests(client);
    },
  });

  const title = shortTitle(target.title);
  const steps = stepsOf(phase, request.stages, request.events);
  const pending = phase === 'pending-security' || phase === 'pending-risk';
  const yours = request.actions.includes('approve');
  const same = pending && !yours && !request.mine && steps.some((s) => s.by === me.email);
  const asked = request.events.findLast((e) => e.action === 'request-changes');
  const applied = finding?.applied === true;
  const valid = phase === 'approved' || phase === 'expiring-soon';
  const canRenew =
    finding !== undefined &&
    finding.status !== 'fixed' &&
    (phase === 'expiring-soon' || phase === 'expired') &&
    can(me.roles, 'requests:create');
  const doneText =
    done === undefined
      ? sent !== undefined && phase === 'pending-security'
        ? t(`req.done.${sent}`)
        : undefined
      : t(`req.done.${done.action === 'approve' && done.more ? 'approveFirst' : done.action}`);

  return (
    <Page
      title={id}
      lead={
        <LeadRow title={title}>
          <span className="scan">
            <b>{id}</b>
            <PhaseBadge phase={phase} />
            <SeverityLabel severity={target.severity} />
            <RepositoryName id={target.repository} />
          </span>
        </LeadRow>
      }
    >
      {valid ? (
        <Section title={t('req.apply')}>
          <div className="apply">
            <p>{t(applied ? 'req.applyDone' : 'req.applyNext')}</p>
            {!applied && (
              <p>
                {t('req.applyNeeds')}{' '}
                <a href={APPLY_GUIDE[i18n.language === 'es' ? 'es' : 'en']} rel="noreferrer">
                  {t('req.applyGuide')}
                </a>
              </p>
            )}
          </div>
        </Section>
      ) : (
        applied && <Note>{t('req.applyEnds')}</Note>
      )}
      <div className="two">
        <div className="parts">
          <Section title={t('req.request')}>
            <DraftFacts draft={request.draft}>
              {request.renewals > 0 && (
                <>
                  <dt>{t('req.renewal')}</dt>
                  <dd>
                    {t('req.renewals', { n: request.renewals })}{' '}
                    {request.renews !== undefined && (
                      <Link to="/request" search={{ id: request.renews }}>
                        {t('req.see', { id: request.renews })}
                      </Link>
                    )}
                  </dd>
                </>
              )}
            </DraftFacts>
          </Section>
          <Section title={t('req.finding')} extra={<SeeFinding target={target} />}>
            <dl className="facts long">
              <dt>{t('sev.label')}</dt>
              <dd>
                <SeverityLabel severity={target.severity} />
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
              <dd>{t(`req.nowIs.${finding?.status ?? 'gone'}`)}</dd>
            </dl>
            {target.severityOverridden === true && <Note>{t('req.overridden')}</Note>}
            {pending &&
              finding !== undefined &&
              finding.status !== 'fixed' &&
              finding.severity !== target.severity && (
                <Note>
                  {t('req.severityChanged', {
                    from: t(`sev.${target.severity}`),
                    to: t(`sev.${finding.severity}`),
                  })}
                </Note>
              )}
          </Section>
        </div>
        <div className="parts">
          <Section title={t('req.approvals')}>
            <ApprovalSteps
              requester={request.requester}
              mine={request.mine}
              createdAt={request.createdAt}
              steps={steps}
              yours={yours}
              fresh={done !== undefined}
            />
          </Section>
          <div className="act">
            {doneText !== undefined && <Done key={done?.times ?? 0}>{doneText}</Done>}
            {decide.isError && (
              <Note tone="bad" alert>
                <b>{t('req.errorTitle')}.</b> {t(`req.error.${problemOf(decide.error)}`)}
              </Note>
            )}
            {request.mine && pending && <p className="muted">{t('req.ownNote')}</p>}
            {same && can(me.roles, 'requests:decide') && (
              <p className="muted">{t('req.sameNote')}</p>
            )}
            {request.canResubmit && (
              <>
                {asked?.comment !== undefined && (
                  <Note>
                    <b>{t('req.askedToChange')}</b>
                    <p className="said">{asked.comment}</p>
                  </Note>
                )}
                <p>
                  <Link className="btn" to="/request-new" search={{ id }}>
                    {t('req.fix')}
                  </Link>
                </p>
              </>
            )}
            {canRenew && (
              <p>
                <Link
                  className="btn"
                  to="/request-new"
                  search={{ pipeline: target.pipeline, fingerprint: target.fingerprint }}
                >
                  {t('req.again')}
                </Link>
              </p>
            )}
            {request.actions.length > 0 && (
              <Section
                title={t(
                  request.actions.every((a) => a === 'withdraw') ? 'req.notNeeded' : 'req.decision',
                )}
              >
                {changed && (
                  // The failed decision already announced it.
                  <Note alert={!decide.isError}>
                    <p>{t('req.changed')}</p>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => {
                        setRead(request.version);
                      }}
                    >
                      {t('req.changedRead')}
                    </button>
                  </Note>
                )}
                <DecisionPanel
                  // What was written stays until it is saved.
                  key={done?.times ?? 0}
                  id={id}
                  actions={request.actions}
                  pending={decide.isPending}
                  blocked={
                    isReadOnly(me)
                      ? t('req.sampleNote')
                      : changed
                        ? t('req.changedWait')
                        : undefined
                  }
                  onDecide={(action, comment) => {
                    decide.mutate({ action, comment });
                  }}
                />
              </Section>
            )}
          </div>
        </div>
      </div>
      <Section title={t('req.history')}>
        <RequestHistory events={request.events} />
      </Section>
    </Page>
  );
}
