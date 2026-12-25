import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormat } from '../format.js';
import {
  checkForm,
  dayFrom,
  fieldsOf,
  type DraftField,
  type DraftForm,
  type ExceptionType,
  type RequestDraft,
  type TypeOption,
} from '../requests.js';
import { Note, useProblem } from './Requests.js';

/** First the one that ends with the problem fixed. */
const ORDER: readonly ExceptionType[] = [
  'remediation-pending',
  'risk-acceptance',
  'false-positive',
];
const SHORT: readonly DraftField[] = ['owner', 'ticket', 'expires'];

/**
 * Asks for an exception, or answers the changes that were asked. It only knows what is allowed:
 * the owner sends it and says what went wrong; what is written stays either way.
 */
export function RequestForm(props: {
  types: readonly TypeOption[];
  initial: DraftForm;
  sendLabel: string;
  pending: boolean;
  /** Why it was not saved. */
  error?: string | undefined;
  /** Nothing can be sent from here, and why. */
  blocked?: string | undefined;
  cancel?: ReactNode;
  now?: Date;
  onChange?: (form: DraftForm) => void;
  onSend: (draft: RequestDraft) => void;
}): ReactElement {
  const { types, pending, blocked, now = new Date() } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const say = useProblem();
  const only = types.length === 1 ? types[0]?.type : undefined;
  const [form, setForm] = useState<DraftForm>(() => {
    const { type } = props.initial;
    return { ...props.initial, type: only ?? (types.some((x) => x.type === type) ? type : '') };
  });
  // Problems show when leaving a field that has something, and all of them after trying to send.
  const [left, setLeft] = useState<ReadonlySet<DraftField>>(new Set());
  const [tries, setTries] = useState(0);
  const element = useRef<HTMLFormElement>(null);
  const own = useId();
  useEffect(() => {
    if (tries > 0) element.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  const chosen = types.find((x) => x.type === form.type);
  const limits = { from: dayFrom(now, 1), to: dayFrom(now, chosen?.maxDays ?? 1) };
  const result = checkForm(form, chosen?.maxDays ?? 0, now);
  const problems = 'problems' in result ? result.problems : {};
  const change = (patch: Partial<DraftForm>) => {
    const next = { ...form, ...patch };
    setForm(next);
    props.onChange?.(next);
  };

  const input = (name: DraftField): ReactElement => {
    const problem = problems[name];
    const shown = problem !== undefined && (tries > 0 || (left.has(name) && form[name] !== ''));
    const id = `${own}${name}`;
    const common = {
      id,
      name,
      value: form[name],
      disabled: blocked !== undefined,
      readOnly: pending,
      'aria-required': true,
      'aria-invalid': shown,
      'aria-describedby': shown ? `${id}-hint ${id}-error` : `${id}-hint`,
      onChange: (e: { target: { value: string } }) => {
        change({ [name]: e.target.value });
      },
      onBlur: () => {
        setLeft((before) => new Set(before).add(name));
      },
    };
    return (
      <div key={name} className="f">
        <label htmlFor={id}>{t(`req.field.${name}`)}</label>
        <span className="hint" id={`${id}-hint`}>
          {t(`req.hint.${name}`, { date: format.date(limits.to) })}
        </span>
        {name === 'expires' ? (
          <input type="date" min={limits.from} max={limits.to} {...common} />
        ) : name === 'ticket' ? (
          <input type="url" autoComplete="off" placeholder="https://" {...common} />
        ) : name === 'owner' ? (
          <input type="text" autoComplete="off" {...common} />
        ) : (
          <textarea {...common} />
        )}
        {shown && (
          <span className="err" id={`${id}-error`}>
            {say(problem, limits)}
          </span>
        )}
      </div>
    );
  };

  const fields = form.type === '' ? [] : fieldsOf(form.type);
  return (
    <form
      ref={element}
      className="ask-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (pending || blocked !== undefined) return;
        if ('draft' in result) props.onSend(result.draft);
        else setTries(tries + 1);
      }}
    >
      {blocked !== undefined && <Note>{blocked}</Note>}
      {only === 'false-positive' && <Note>{t('req.onlyFalsePositive')}</Note>}
      <fieldset className="kinds" disabled={blocked !== undefined}>
        <legend>{t('req.kindTitle')}</legend>
        {ORDER.flatMap((type) => types.filter((x) => x.type === type)).map((x) => (
          <label key={x.type} className="kind">
            <input
              type="radio"
              name="type"
              checked={form.type === x.type}
              aria-labelledby={`${own}${x.type}`}
              aria-describedby={`${own}${x.type}-days ${own}${x.type}-help`}
              onChange={() => {
                if (!pending) change({ type: x.type });
              }}
            />
            <b id={`${own}${x.type}`}>{t(`detail.exTypes.${x.type}`)}</b>
            <span className="muted num" id={`${own}${x.type}-days`}>{t('req.upTo', { count: x.maxDays })}</span>
            <small id={`${own}${x.type}-help`}>
              {t(`req.kind.${x.type}`)}{' '}
              {t(`req.approvers.${x.stages.includes('risk') ? 'risk' : 'security'}`)}
            </small>
          </label>
        ))}
      </fieldset>
      {fields.length > 0 && (
        <>
          <div className="fields">
            {fields.filter((f) => !SHORT.includes(f)).map(input)}
            <div className="fields c2">{fields.filter((f) => SHORT.includes(f)).map(input)}</div>
          </div>
          {props.error !== undefined && (
            <Note tone="bad" alert>
              <b>{t('req.errorTitle')}.</b> {props.error}
            </Note>
          )}
        </>
      )}
      <div className="d-act">
        {fields.length > 0 && (
          <button
            type="submit"
            className="btn"
            disabled={blocked !== undefined}
            aria-disabled={pending}
          >
            {pending ? t('req.sending') : props.sendLabel}
          </button>
        )}
        {props.cancel}
      </div>
    </form>
  );
}
