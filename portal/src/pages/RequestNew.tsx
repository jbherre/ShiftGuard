import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EMPTY_DRAFT,
  Note,
  RequestForm,
  SeverityLabel,
  StateBox,
  requestProblem,
  toForm,
  type DraftForm,
  type RequestDraft,
} from '@shiftguard/design';
import { findingId } from '../adapt.js';
import {
  ApiError,
  createRequest,
  isReadOnly,
  meQuery,
  problemOf,
  refreshRequests,
  requestOptionsQuery,
  requestQuery,
  resubmitRequest,
  type Me,
  type Saved,
} from '../api.js';
import { dropDraft, saveDraft, savedDraft } from '../drafts.js';
import { RepositoryName, SeeFinding } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';

/** A new request over a finding, or the answer to the changes asked in one. */
export function RequestNewPage(): ReactElement | null {
  const { id, pipeline, fingerprint } = useSearch({ from: '/request-new' });
  const { data: me } = useQuery(meQuery);
  if (me == null) return null;
  return id === undefined ? (
    <New
      key={findingId(pipeline ?? '', fingerprint ?? '')}
      me={me}
      pipeline={pipeline ?? ''}
      fingerprint={fingerprint ?? ''}
    />
  ) : (
    <Again key={id} me={me} id={id} />
  );
}

function New(props: { me: Me; pipeline: string; fingerprint: string }): ReactElement {
  const { me, pipeline, fingerprint } = props;
  const { t } = useTranslation();
  const query = useQuery(requestOptionsQuery(pipeline, fingerprint));
  const title = t('req.newTitle');
  const current = query.data?.current;
  if (current !== undefined) {
    return (
      <Page title={title} lead={<LeadRow title={title} />}>
        <StateBox
          icon="doc"
          title={t('req.exists')}
          action={
            <Link className="btn sm" to="/request" search={{ id: current.id }}>
              {t('req.see', { id: current.id })}
            </Link>
          }
        >
          {t('req.existsText', { id: current.id })}
        </StateBox>
      </Page>
    );
  }
  return (
    <Ask
      me={me}
      {...{ pipeline, fingerprint, title }}
      about={findingId(pipeline, fingerprint)}
      help={t('req.newHelp')}
      initial={EMPTY_DRAFT}
      sendLabel={t('req.send')}
      sent="submit"
      send={(draft) => createRequest(me, { pipeline, fingerprint, draft })}
    />
  );
}

function Again(props: { me: Me; id: string }): ReactElement {
  const { me, id } = props;
  const { t } = useTranslation();
  const query = useQuery(requestQuery(id));
  const title = t('req.editTitle', { id });
  const request = query.data;
  if (request === undefined) {
    return query.error instanceof ApiError && query.error.status < 500 ? (
      <Refused title={title} error={query.error} />
    ) : (
      <Waiting title={title} query={query} failed={t('req.failedTitle')} />
    );
  }
  if (!request.canResubmit) {
    return (
      <Page title={title} lead={<LeadRow title={title} />}>
        <StateBox
          icon="doc"
          title={t('req.error.wrong-state')}
          action={
            <Link className="btn sm" to="/request" search={{ id }}>
              {t('req.see', { id })}
            </Link>
          }
        />
      </Page>
    );
  }
  const asked = request.events.findLast((e) => e.action === 'request-changes');
  return (
    <Ask
      me={me}
      title={title}
      pipeline={request.target.pipeline}
      fingerprint={request.target.fingerprint}
      // Another round of changes is another text.
      about={`${id} ${String(request.version)}`}
      help={t('req.editHelp')}
      initial={toForm(request.draft)}
      sendLabel={t('req.sendAgain')}
      sent="resubmit"
      send={(draft) => resubmitRequest(me, { id, version: request.version, draft })}
    >
      {asked?.comment !== undefined && (
        <Note>
          <b>{t('req.askedToChange')}</b>
          <p className="said">{asked.comment}</p>
        </Note>
      )}
    </Ask>
  );
}

function Refused(props: { title: string; error: ApiError }): ReactElement {
  const { t } = useTranslation();
  const problem = requestProblem(props.error.code);
  return (
    <Page title={props.title} lead={<LeadRow title={props.title} />}>
      <StateBox
        icon="warn"
        alert
        title={problem === 'finding-closed' ? t('req.closedTitle') : t(`req.error.${problem}`)}
        action={
          <Link className="btn sec sm" to="/requests">
            {t('req.title')}
          </Link>
        }
      >
        {problem === 'finding-closed' ? t('req.error.finding-closed') : undefined}
      </StateBox>
    </Page>
  );
}

function Ask(props: {
  me: Me;
  title: string;
  help: string;
  pipeline: string;
  fingerprint: string;
  about: string;
  initial: DraftForm;
  sendLabel: string;
  sent: 'submit' | 'resubmit';
  send: (draft: RequestDraft) => Promise<Saved>;
  children?: ReactNode;
}): ReactElement {
  const { me, title, about, sent } = props;
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const query = useQuery(requestOptionsQuery(props.pipeline, props.fingerprint));
  const send = useMutation({
    mutationFn: props.send,
    onSuccess: async ({ id }) => {
      dropDraft(me.email, about);
      // First the new page: this one would say that the finding already has a request.
      client.removeQueries({ queryKey: requestQuery(id).queryKey });
      await navigate({ to: '/request', search: { id }, state: { sent }, replace: true });
      await refreshRequests(client);
    },
    onError: async (error) => {
      if (problemOf(error) === 'csrf') {
        await client.invalidateQueries({ queryKey: meQuery.queryKey });
      }
    },
  });
  const options = query.data;
  if (options === undefined) {
    return query.error instanceof ApiError && query.error.status < 500 ? (
      <Refused title={title} error={query.error} />
    ) : (
      <Waiting title={title} query={query} failed={t('req.failedTitle')} />
    );
  }
  const { target } = options;
  return (
    <Page title={title} lead={<LeadRow title={title}>{props.help}</LeadRow>}>
      <div className="ask-page">
        <section className="about">
          <h2>{target.title}</h2>
          <p className="scan">
            <SeverityLabel severity={target.severity} />
            <RepositoryName id={target.repository} />
            {target.file !== undefined && <code translate="no">{target.file}</code>}
            <SeeFinding target={target} />
          </p>
          {options.renewals > 0 && <p>{t('req.renewals', { n: options.renewals })}</p>}
          {target.severityOverridden === true && <p>{t('req.overridden')}</p>}
        </section>
        {props.children}
        <RequestForm
          types={options.types}
          initial={savedDraft(me.email, about) ?? props.initial}
          sendLabel={props.sendLabel}
          pending={send.isPending}
          error={send.isError ? t(`req.error.${problemOf(send.error)}`) : undefined}
          blocked={isReadOnly(me) ? t('req.sampleNote') : undefined}
          cancel={
            <Link
              className="btn sec"
              to="/requests"
              onClick={() => {
                dropDraft(me.email, about);
              }}
            >
              {t('req.cancel')}
            </Link>
          }
          onChange={(form) => {
            saveDraft(me.email, about, form);
          }}
          onSend={(draft) => {
            send.mutate(draft);
          }}
        />
      </div>
    </Page>
  );
}
