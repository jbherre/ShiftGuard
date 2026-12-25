import { Fragment, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { safeHttpsUrl } from '@shiftguard/core/report-schema';
import { useFormat } from '../format.js';
import { shortTitle } from '../gate.js';
import {
  REQUEST_VIEWS,
  STAGE_ROLES,
  checkComment,
  fieldsOf,
  type Decision,
  type Problem,
  type RequestAction,
  type RequestChange,
  type RequestDraft,
  type RequestPhase,
  type RequestRow,
  type RequestView,
  type Step,
  type StepStatus,
} from '../requests.js';
import { Icon, type IconName } from './Icon.js';
import { Badge, SeverityLabel, type Tone } from './Severity.js';

const PHASES: Record<RequestPhase, readonly [Tone, IconName]> = {
  'pending-security': ['wait', 'clock'],
  'pending-risk': ['wait', 'clock'],
  'changes-requested': ['warn', 'warn'],
  approved: ['ok', 'check'],
  'expiring-soon': ['warn', 'clock'],
  expired: ['fail', 'stop'],
  rejected: ['fail', 'x'],
  withdrawn: ['off', 'out'],
  revoked: ['fail', 'stop'],
};

export function PhaseBadge(props: { phase: RequestPhase }): ReactElement {
  const { t } = useTranslation();
  const [tone, icon] = PHASES[props.phase];
  return (
    <Badge tone={tone} icon={icon}>
      {t(`req.phase.${props.phase}`)}
    </Badge>
  );
}

/** A warning, an error or a good result in its own box. */
export function Note(props: {
  tone?: 'warn' | 'bad' | 'good';
  alert?: boolean;
  children: ReactNode;
}): ReactElement {
  const { tone = 'warn' } = props;
  return (
    <div className={`note ${tone}`} role={props.alert === true ? 'alert' : undefined}>
      <Icon name={tone === 'good' ? 'check' : 'warn'} />
      <div>{props.children}</div>
    </div>
  );
}

/** Says that something was done, and takes the focus of the button that is gone. */
export function Done(props: { children: ReactNode }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <div ref={box} tabIndex={-1} role="status" className="done-msg">
      <Note tone="good">{props.children}</Note>
    </div>
  );
}

/* Lists */

/** Which requests to see, with how many there are of each. */
export function RequestViews(props: {
  value: RequestView;
  counts: Record<RequestView, number>;
  onChange: (view: RequestView) => void;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <fieldset className="togs">
      <legend className="vh">{t('req.view')}</legend>
      {REQUEST_VIEWS.map((view) => (
        <label key={view} className="tog">
          <input
            type="radio"
            name="view"
            checked={props.value === view}
            onChange={() => {
              props.onChange(view);
            }}
          />
          <span>
            {t(`req.views.${view}`)}
            <small className="num">{format.number(props.counts[view])}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** How a request opens: a link in the portal, a button inside Azure DevOps. */
export type OpenRequest = (id: string, title: ReactNode) => ReactNode;

export function RequestsTable(props: {
  rows: readonly RequestRow[];
  open: OpenRequest;
  /** The name of a repository by its id. */
  repository: (id: string) => string;
  label: string;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="wrap">
      <table className="stack t-req" aria-label={props.label}>
        <thead>
          <tr>
            <th scope="col">{t('req.one')}</th>
            <th scope="col">{t('find.finding')}</th>
            <th scope="col">{t('sev.label')}</th>
            <th scope="col">{t('find.status')}</th>
            <th scope="col">{t('detail.exUntil')}</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => (
            <tr key={r.id}>
              <td>
                {props.open(r.id, r.id)}
                <small>{r.mine ? t('req.you', { name: r.requester }) : r.requester}</small>
              </td>
              <td>
                {shortTitle(r.target.title)}
                <small>
                  {props.repository(r.target.repository)}, {t(`detail.exTypes.${r.type}`)}
                </small>
              </td>
              <td>
                <SeverityLabel severity={r.target.severity} />
              </td>
              <td>
                <PhaseBadge phase={r.phase} />
              </td>
              <td data-l={t('detail.exUntil')}>
                {format.date(r.expires)}
                <small>
                  <Lifetime row={r} />
                </small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Only an approved exception counts down; before that, it is the date someone asked for. */
function Lifetime(props: { row: Pick<RequestRow, 'phase' | 'daysLeft'> }): ReactNode {
  const { t } = useTranslation();
  const { phase, daysLeft } = props.row;
  if (phase === 'approved' || phase === 'expiring-soon') {
    return daysLeft === 0 ? t('req.lastDay') : t('req.daysLeft', { count: daysLeft });
  }
  return phase === 'expired' ? null : t('req.asked');
}

/* One request */

/** The answers of the person who asked, with the names of the form. */
export function DraftFacts(props: {
  draft: RequestDraft;
  /** Before the text: who asked, renewals. */
  children?: ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const { draft } = props;
  const values = new Map<string, string>(Object.entries(draft));
  return (
    <dl className="facts long">
      <dt>{t('detail.exType')}</dt>
      <dd>{t(`detail.exTypes.${draft.type}`)}</dd>
      {props.children}
      {fieldsOf(draft.type).map((field) => {
        const value = values.get(field) ?? '';
        const url = field === 'ticket' ? safeHttpsUrl(value) : undefined;
        return (
          <Fragment key={field}>
            <dt>{t(`req.field.${field}`)}</dt>
            <dd>
              {field === 'expires' ? (
                format.date(value)
              ) : url === undefined ? (
                value
              ) : (
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {url}
                </a>
              )}
            </dd>
          </Fragment>
        );
      })}
    </dl>
  );
}

const STEP_ICONS: Record<StepStatus, IconName> = {
  done: 'check',
  now: 'clock',
  no: 'x',
  next: 'clock',
  again: 'clock',
  none: 'clock',
};

/** Who asked, who approved and who is being waited for. */
export function ApprovalSteps(props: {
  requester: string;
  mine: boolean;
  createdAt: string;
  steps: readonly Step[];
  /** The pending step can be decided by the person who looks at it. */
  yours: boolean;
  /** Something just changed: the line advances to the next step. */
  fresh?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const who = (s: Step): string => {
    if (s.by !== undefined) return [s.by, format.stamp(s.at ?? '')].join(', ');
    if (s.status === 'now') return t(props.yours ? 'req.step.yours' : 'req.step.now');
    return s.status === 'done' || s.status === 'no' ? '' : t(`req.step.${s.status}`);
  };
  return (
    <ol className={props.fresh === true ? 'steps fresh' : 'steps'}>
      <li className="done">
        <Dot icon="check" />
        <div>
          <b>{t('req.requested')}</b>
          <small>
            {props.mine ? t('req.you', { name: props.requester }) : props.requester},{' '}
            {format.stamp(props.createdAt)}
          </small>
        </div>
      </li>
      {props.steps.map((s) => (
        <li key={s.stage} className={s.status} aria-current={s.status === 'now' ? 'step' : undefined}>
          <Dot icon={STEP_ICONS[s.status]} />
          <div>
            <b>{t(`role.${STAGE_ROLES[s.stage]}`)}</b>
            <small>
              {s.status === 'no' && `${t('req.phase.rejected')}, `}
              {who(s)}
            </small>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Dot(props: { icon: IconName }): ReactElement {
  return (
    <span className="dot">
      <Icon name={props.icon} />
    </span>
  );
}

const DID: Record<RequestAction, readonly [string, IconName]> = {
  submit: ['', 'doc'],
  resubmit: ['', 'doc'],
  approve: ['done', 'check'],
  'request-changes': ['now', 'warn'],
  reject: ['no', 'x'],
  withdraw: ['', 'out'],
  revoke: ['no', 'stop'],
};

/** Everything that happened, with what each person wrote. */
export function RequestHistory(props: { events: readonly RequestChange[] }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <ol className="steps">
      {props.events.map((e) => {
        const [status, icon] = DID[e.action];
        return (
          <li key={e.seq} className={status}>
            <Dot icon={icon} />
            <div>
              <b>{t(`req.did.${e.action}`)}</b>
              <small>
                {e.by}, <time dateTime={e.at}>{format.stamp(e.at)}</time>
              </small>
              {e.comment !== undefined && <p className="said">{e.comment}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The text of a problem with something that was written. */
export function useProblem(): (
  problem: Problem,
  limits?: { from: string; to: string },
) => string {
  const { t } = useTranslation();
  const format = useFormat();
  return (problem, limits) => {
    switch (problem.code) {
      case 'short':
      case 'long':
        return t(`req.invalid.${problem.code}`, { n: format.number(problem.n) });
      case 'date':
        return t('req.invalid.date', {
          from: format.date(limits?.from ?? ''),
          to: format.date(limits?.to ?? ''),
        });
      case 'empty':
      case 'url':
        return t(`req.invalid.${problem.code}`);
    }
  };
}

type Final = 'reject' | 'withdraw' | 'revoke';
const isFinal = (action: Decision): action is Final =>
  action === 'reject' || action === 'withdraw' || action === 'revoke';

/** The comment and one button per action. What cannot be undone is asked twice. */
export function DecisionPanel(props: {
  id: string;
  actions: readonly Decision[];
  pending: boolean;
  /** Nothing can be decided here, and why. */
  blocked?: string | undefined;
  /** Instead of the usual question before what cannot be undone. */
  question?: string | undefined;
  onDecide: (action: Decision, comment: string | undefined) => void;
}): ReactElement {
  const { id, actions, pending, blocked } = props;
  const { t } = useTranslation();
  const say = useProblem();
  const [comment, setComment] = useState('');
  const [problem, setProblem] = useState<Problem>();
  const [chosen, setChosen] = useState<Final>();
  const field = useRef<HTMLTextAreaElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const own = useId();
  // The request may change under the question: only what is still possible is asked.
  const asking = chosen !== undefined && actions.includes(chosen) ? chosen : undefined;
  useEffect(() => {
    if (asking !== undefined) question.current?.focus();
  }, [asking]);

  const send = (action: Decision) => {
    if (pending) return;
    const text = comment.trim();
    props.onDecide(action, text === '' ? undefined : text);
  };
  const choose = (action: Decision) => {
    if (blocked !== undefined || pending) return;
    const found = checkComment(action, comment);
    setProblem(found);
    if (found !== undefined) field.current?.focus();
    else if (isFinal(action)) setChosen(action);
    else send(action);
  };
  const optional = actions.every((a) => a === 'withdraw');

  return (
    <div className="decide">
      {blocked !== undefined && <Note>{blocked}</Note>}
      <div className="f">
        <label htmlFor={own}>{t('req.comment')}</label>
        <span className="hint" id={`${own}-hint`}>
          {t(optional ? 'req.commentOptional' : 'req.commentHint')}
        </span>
        <textarea
          ref={field}
          id={own}
          value={comment}
          disabled={blocked !== undefined}
          readOnly={asking !== undefined || pending}
          aria-required={!optional}
          aria-invalid={problem !== undefined}
          aria-describedby={`${own}-hint${problem === undefined ? '' : ` ${own}-error`}`}
          onChange={(e) => {
            setComment(e.target.value);
            setProblem(undefined);
          }}
        />
        {problem !== undefined && (
          <span className="err" id={`${own}-error`}>
            {say(problem)}
          </span>
        )}
      </div>
      {asking === undefined ? (
        <div className="d-act">
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className={action === 'approve' ? 'btn' : 'btn sec'}
              disabled={blocked !== undefined}
              aria-disabled={pending}
              onClick={() => {
                choose(action);
              }}
            >
              {t(`req.act.${action}`)}
            </button>
          ))}
        </div>
      ) : (
        <div ref={question} className="sure" role="group" aria-labelledby={`${own}-sure`} tabIndex={-1}>
          <p id={`${own}-sure`}>{props.question ?? t(`req.confirm.${asking}`, { id })}</p>
          <div className="d-act">
            <button
              type="button"
              className="btn"
              aria-disabled={pending}
              onClick={() => {
                send(asking);
              }}
            >
              {t(pending ? 'req.sending' : `req.confirmYes.${asking}`)}
            </button>
            <button
              type="button"
              className="btn sec"
              aria-disabled={pending}
              onClick={() => {
                if (pending) return;
                setChosen(undefined);
                field.current?.focus();
              }}
            >
              {t('req.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Text to take somewhere else, with a button that says whether it was copied. */
export function CopyBlock(props: { text: string; label: string }): ReactElement {
  const { t } = useTranslation();
  const [result, setResult] = useState<'copied' | 'copyFailed'>();
  return (
    <>
      <pre className="snippet" tabIndex={0} role="region" aria-label={props.label} translate="no">
        {props.text}
      </pre>
      <div className="copy">
        <button
          type="button"
          className="btn sec sm"
          onClick={() => {
            navigator.clipboard.writeText(props.text).then(
              () => {
                setResult('copied');
              },
              () => {
                setResult('copyFailed');
              },
            );
          }}
        >
          {t('detail.copy')}
        </button>
        <span role="status">{result !== undefined && t(`detail.${result}`)}</span>
      </div>
    </>
  );
}

export function AuditTable(props: {
  events: readonly RequestChange[];
  open: OpenRequest;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="wrap">
      <table className="stack t-audit" aria-label={t('audit.title')}>
        <thead>
          <tr>
            <th scope="col">{t('audit.when')}</th>
            <th scope="col">{t('audit.who')}</th>
            <th scope="col">{t('audit.what')}</th>
            <th scope="col">{t('req.one')}</th>
            <th scope="col">{t('audit.change')}</th>
            <th scope="col">{t('req.comment')}</th>
          </tr>
        </thead>
        <tbody>
          {props.events.map((e) => (
            <tr key={`${e.requestId} ${String(e.seq)}`}>
              <td className="num">
                <time dateTime={e.at}>{format.stamp(e.at)}</time>
              </td>
              <td data-l={t('audit.who')}>
                {e.by}
                <small>{format.list(e.roles.map((role) => t(`role.${role}`)))}</small>
              </td>
              <td data-l={t('audit.what')}>{t(`req.did.${e.action}`)}</td>
              <td data-l={t('req.one')}>{props.open(e.requestId, e.requestId)}</td>
              <td data-l={t('audit.change')}><span>
                {e.from !== undefined && (
                  <>
                    <span className="muted">{t(`req.phase.${e.from}`)}</span>
                    <Icon name="chev" className="to" />
                    <span className="vh"> {t('audit.to')} </span>
                  </>
                )}
                {t(`req.phase.${e.to}`)}
              </span></td>
              {/* Empty cells disappear on phones. */}
              <td data-l={e.comment === undefined ? undefined : t('req.comment')}>{e.comment}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
