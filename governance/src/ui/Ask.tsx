import { maxDays, stagesFor, typesFor } from '@shiftguard/core/requests';
import {
  EMPTY_DRAFT,
  Note,
  RequestForm,
  SeverityLabel,
  StateBox,
  shortTitle,
  toForm,
  useFormat,
  type DraftForm,
  type RequestDraft,
} from '@shiftguard/design';
import { useDeferredValue, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { createRequest, resubmitRequest } from '../actions.js';
import { historyOf } from '../events.js';
import { findingKey, type FoundFinding } from '../findings.js';
import { sameId } from '../ports.js';
import { lastOver, renewalsOver, type RequestRecord } from '../registry.js';
import { Title, useErrorText, useHub, useOpenRequest } from './parts.js';

const SHOWN = 50;
/** With one of these, another request over the same finding is refused. */
const TAKEN: readonly string[] = [
  'pending-security',
  'pending-risk',
  'changes-requested',
  'approved',
];
const taken = (record: RequestRecord | undefined): record is RequestRecord =>
  record !== undefined && TAKEN.includes(record.phase);

export function FindingsPage(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const { snapshot, go } = useHub();
  const open = useOpenRequest();
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim().toLowerCase());
  const matches = snapshot.findings.filter(({ target: x, repositoryName }) =>
    [x.title, x.ruleId, x.file ?? '', repositoryName].some((v) => v.toLowerCase().includes(query)),
  );
  return (
    <>
      <div className="stackup">
        <Title>{t('gov.pickTitle')}</Title>
        <p className="g-lead">{t('gov.pickHelp')}</p>
      </div>
      {snapshot.findings.length === 0 ? (
        <StateBox icon="pipe" title={t('gov.noReports')}>
          {t('gov.noReportsText')}
        </StateBox>
      ) : (
        <div>
          <div className="filters" role="search">
            <label className="f search">
              {t('gov.search')}
              <input
                type="search"
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                }}
              />
            </label>
          </div>
          {matches.length === 0 ? (
            <StateBox icon="find" title={t('gov.noFindings')}>
              {t('gov.noFindingsText')}
            </StateBox>
          ) : (
            <>
              {matches.length > SHOWN && (
                <p className="muted" role="status">
                  {t('gov.firstFindings', {
                    n: format.number(SHOWN),
                    total: format.number(matches.length),
                  })}
                </p>
              )}
              <div className="wrap">
                <table className="stack" aria-label={t('gov.nav.findings')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('find.finding')}</th>
                      <th scope="col">{t('sev.label')}</th>
                      <th scope="col">{t('detail.where')}</th>
                      <th scope="col">{t('req.one')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matches.slice(0, SHOWN).map((f) => {
                      const last = lastOver(snapshot.records, f);
                      const title = shortTitle(f.target.title);
                      return (
                        <tr key={findingKey(f.target)}>
                          <td>
                            {title}
                            <small>{f.target.ruleId}</small>
                          </td>
                          <td>
                            <SeverityLabel severity={f.target.severity} />
                          </td>
                          <td>
                            <span>
                              {f.repositoryName}
                              <small>{f.target.file}</small>
                            </span>
                          </td>
                          <td>
                            {taken(last) ? (
                              open(last.file.id, t('gov.hasOne', { id: last.file.id }))
                            ) : (
                              <button
                                type="button"
                                className="btn sec sm"
                                aria-label={t('gov.askFor', { title })}
                                onClick={() => {
                                  go({ page: 'new', finding: findingKey(f.target) });
                                }}
                              >
                                {t('gov.ask')}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

export function NewPage(props: { finding: string }): ReactElement {
  const { t } = useTranslation();
  const { backend, snapshot } = useHub();
  const open = useOpenRequest();
  const finding = snapshot.findings.find((f) => findingKey(f.target) === props.finding);
  if (finding === undefined) {
    return (
      <StateBox level={1} icon="warn" title={t('req.closedTitle')}>
        {t('req.error.finding-closed')}
      </StateBox>
    );
  }
  const last = lastOver(snapshot.records, finding);
  if (taken(last)) {
    const { id } = last.file;
    return (
      <StateBox
        level={1}
        icon="doc"
        title={t('req.exists')}
        action={open(id, t('req.see', { id }))}
      >
        {t('req.existsText', { id })}
      </StateBox>
    );
  }
  return (
    <AskPage
      title={t('req.newTitle')}
      finding={finding}
      renewals={renewalsOver(snapshot.records, finding)}
      initial={EMPTY_DRAFT}
      sendLabel={t('req.send')}
      sent="submit"
      send={(draft) => createRequest(backend, snapshot, finding, draft, new Date())}
    />
  );
}

export function AgainPage(props: { id: string }): ReactElement {
  const { id } = props;
  const { t } = useTranslation();
  const { backend, snapshot } = useHub();
  const open = useOpenRequest();
  const record = snapshot.records.find((r) => r.file.id === id);
  // What was asked, read once: it stays while the answer is written.
  const [asked, setAsked] = useState<string>();
  useEffect(() => {
    if (record === undefined) return;
    historyOf(backend, snapshot, record)
      .then((events) => {
        setAsked(events.findLast((e) => e.comment !== undefined)?.comment);
      })
      .catch(() => undefined);
  }, [backend, snapshot, record]);
  if (
    record?.finding === undefined ||
    record.phase !== 'changes-requested' ||
    !sameId(record.pull.createdBy.id, snapshot.me.id)
  ) {
    return (
      <StateBox
        level={1}
        icon="doc"
        title={t('req.error.wrong-state')}
        action={open(id, t('req.see', { id }))}
      />
    );
  }
  return (
    <AskPage
      title={t('req.editTitle', { id })}
      finding={record.finding}
      renewals={record.renewals}
      initial={toForm(record.file.draft)}
      sendLabel={t('req.sendAgain')}
      sent="resubmit"
      send={async (draft) => {
        await resubmitRequest(backend, snapshot, record, draft, new Date());
        return id;
      }}
    >
      {asked !== undefined && (
        <Note>
          <b>{t('req.askedToChange')}</b>
          <p className="said">{asked}</p>
        </Note>
      )}
    </AskPage>
  );
}

function AskPage(props: {
  title: string;
  finding: FoundFinding;
  renewals: number;
  initial: DraftForm;
  sendLabel: string;
  sent: 'submit' | 'resubmit';
  send: (draft: RequestDraft) => Promise<string>;
  children?: ReactNode;
}): ReactElement {
  const { finding, renewals, sent } = props;
  const { target } = finding;
  const { t } = useTranslation();
  const say = useErrorText();
  const { go, reload, now } = useHub();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const types = typesFor(target.tool).map((type) => ({
    type,
    maxDays: maxDays(type, target.severity),
    stages: stagesFor(type, target.severity, renewals, target.severityOverridden),
  }));
  const send = async (draft: RequestDraft) => {
    setPending(true);
    setError(undefined);
    try {
      const id = await props.send(draft);
      await reload();
      go({ page: 'request', id, sent });
    } catch (e) {
      setError(e);
      setPending(false);
    }
  };
  return (
    <>
      <div className="stackup">
        <Title>{props.title}</Title>
        <p className="g-lead">{t(sent === 'submit' ? 'req.newHelp' : 'req.editHelp')}</p>
      </div>
      <div className="g-form wide">
        <section className="stackup">
          <h2>{target.title}</h2>
          <p className="scan">
            <SeverityLabel severity={target.severity} />
            <b>{finding.repositoryName}</b>
            {target.file !== undefined && <code translate="no">{target.file}</code>}
          </p>
          {renewals > 0 && <p>{t('req.renewals', { n: renewals })}</p>}
        </section>
        {props.children}
        <RequestForm
          types={types}
          initial={props.initial}
          sendLabel={props.sendLabel}
          pending={pending}
          now={now}
          error={error === undefined ? undefined : say(error)}
          cancel={
            <button
              type="button"
              className="btn sec"
              onClick={() => {
                go({ page: sent === 'submit' ? 'findings' : 'requests' });
              }}
            >
              {t('req.cancel')}
            </button>
          }
          onSend={(draft) => {
            void send(draft);
          }}
        />
      </div>
    </>
  );
}
