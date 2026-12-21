import { useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from './Icon.js';

/** Says what happened and what to do next: no screen is left blank. */
export function StateBox(props: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  /** Announced at once by screen readers. */
  alert?: boolean;
  level?: 1 | 2;
}): ReactElement {
  const Title = props.level === 1 ? 'h1' : 'h2';
  return (
    <div className="state" role={props.alert === true ? 'alert' : undefined}>
      {props.icon !== undefined && <Icon name={props.icon} />}
      <Title className="state-t">{props.title}</Title>
      {props.children !== undefined && <p>{props.children}</p>}
      {props.action}
    </div>
  );
}

const WIDTHS = ['45%', '100%', '88%', '94%', '70%'];

export function Loading(props: { label?: string }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="state loading" role="status">
      <span className="vh">{props.label ?? t('state.loading')}</span>
      {WIDTHS.map((width) => (
        <span key={width} className="sk" style={{ width }} />
      ))}
    </div>
  );
}

export function Section(props: {
  title: string;
  help?: string;
  extra?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <section>
      <div className="sec-h">
        <h2>{props.title}</h2>
        {props.extra ?? (props.help !== undefined && <p>{props.help}</p>)}
      </div>
      {props.children}
    </section>
  );
}

/**
 * One tooltip for the page, for any element with data-tip (lines split by \n). It only repeats
 * what is in the text or in a table, so it is hidden from screen readers.
 */
export function TipLayer(): ReactElement {
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = tip.current;
    if (box === null) return;
    let shown: Element | null = null;
    const onMove = (e: PointerEvent) => {
      const target = e.pointerType === 'touch' ? null : (e.target as Element).closest('[data-tip]');
      if (target !== shown) {
        shown = target;
        box.hidden = target === null;
        const [first = '', ...rest] = (target?.getAttribute('data-tip') ?? '').split('\n');
        const title = document.createElement('b');
        title.textContent = first;
        box.replaceChildren(
          title,
          ...rest.map((line) => {
            const row = document.createElement('div');
            row.textContent = line;
            return row;
          }),
        );
      }
      if (target === null) return;
      const r = box.getBoundingClientRect();
      const below = e.clientY + r.height + 24 <= innerHeight;
      box.style.left = `${String(Math.max(8, Math.min(e.clientX + 14, innerWidth - r.width - 8)))}px`;
      box.style.top = `${String(below ? e.clientY + 16 : e.clientY - r.height - 12)}px`;
    };
    document.addEventListener('pointermove', onMove);
    return () => {
      document.removeEventListener('pointermove', onMove);
    };
  }, []);
  return <div ref={tip} id="tip" aria-hidden="true" hidden />;
}
