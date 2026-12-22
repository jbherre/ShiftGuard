import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { Fix, GateCell } from '@shiftguard/core/fixes';
import { useFormat } from '../format.js';
import {
  NOTHING,
  planResult,
  remaining,
  shortTitle,
  statusOf,
  type Chosen,
  type Lane,
} from '../gate.js';
import { arrive, burst, pop, sweep } from '../motion.js';
import { Icon } from './Icon.js';
import { GateBadge } from './Severity.js';

/** Which fixes are marked, to see what they would open. Nothing is changed anywhere. */
export interface PlanState {
  chosen: Chosen;
  toggle: (key: string) => void;
  clear: () => void;
}

export function usePlan(): PlanState {
  const [chosen, setChosen] = useState<Chosen>(NOTHING);
  const toggle = useCallback((key: string) => {
    setChosen((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  const clear = useCallback(() => {
    setChosen(NOTHING);
  }, []);
  return { chosen, toggle, clear };
}

export function useFixText(): { title: (fix: Fix) => string; detail: (fix: Fix) => string } {
  const { t } = useTranslation();
  return {
    title: (fix) => t(`fix.${fix.kind}`, { name: fix.name }),
    detail: (fix) => {
      if (fix.kind !== 'package') return t('unit.finding', { count: fix.total });
      const { from, to } = fix;
      if (to === undefined) {
        return from === undefined ? t('fix.noneShort') : t('fix.none', { from });
      }
      return from === undefined ? t('fix.to', { to }) : t('fix.range', { from, to });
    },
  };
}

/** Entrances already seen on this visit: coming back to a page does not repeat them. */
const seen = new Set<string>();

export interface LanesProps {
  lanes: readonly Lane[];
  fixes?: readonly Fix[];
  chosen?: Chosen;
  /** Findings stacked per column. */
  rows?: number;
  /** Name of the entrance; without it there is none. */
  entrance?: string;
  className?: string;
  /** What names a lane: a link, a checkbox… */
  name?: (lane: Lane) => ReactNode;
  state?: boolean;
  onOpen?: (cell: GateCell, lane: Lane) => void;
  ref?: Ref<HTMLDivElement>;
}

const columns = (count: number, rows: number) => Math.max(1, Math.ceil(count / rows));

/**
 * The gate: a lane per group, a cell per finding and a post for the policy. Left of the post
 * stops the build. The drawing is hidden from screen readers: the name and the state say it.
 */
export function Lanes({ ref, ...props }: LanesProps): ReactElement {
  const { lanes, fixes = [], chosen = NOTHING, rows = 2, entrance, state = true, onOpen } = props;
  const { t } = useTranslation();
  const text = useFixText();
  const root = useRef<HTMLDivElement>(null);
  const before = useRef<Chosen>(chosen);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(ref, () => root.current, []);

  useLayoutEffect(() => {
    if (entrance === undefined || seen.has(entrance) || root.current === null) return;
    seen.add(entrance);
    arrive(root.current);
  }, [entrance, root]);

  useLayoutEffect(() => {
    const was = before.current;
    before.current = chosen;
    if (was === chosen || root.current === null) return;
    const closing: HTMLElement[] = [];
    for (const cell of root.current.querySelectorAll<HTMLElement>('.cells [data-k]')) {
      const key = cell.dataset['k'] ?? '';
      if (chosen.has(key) && !was.has(key)) {
        closing.push(cell);
        cell.style.transitionDelay = `${String(Math.min(closing.length * 9, 300))}ms`;
      } else {
        cell.style.transitionDelay = '';
      }
    }
    burst(closing);
    for (const e of root.current.querySelectorAll<HTMLElement>('.lane')) {
      const lane = lanes.find((l) => l.id === e.dataset['lane']);
      if (lane === undefined) continue;
      if (statusOf(lane, was) === 'stopped' && statusOf(lane, chosen) !== 'stopped') sweep(e);
    }
  }, [chosen, lanes, root]);

  const byKey = new Map(fixes.map((f) => [f.key, f]));
  const sides = lanes.map((lane) => ({
    lane,
    stop: lane.cells.filter((c) => c.blocks),
    pass: lane.cells.filter((c) => !c.blocks),
  }));
  const style = {
    '--A': Math.max(1, ...sides.map((s) => columns(s.stop.length, rows))),
    '--B': Math.max(1, ...sides.map((s) => columns(s.pass.length, rows))),
    '--R': rows,
  } as CSSProperties;

  const tip = (cell: GateCell) => {
    const fix = cell.fix === undefined ? undefined : byKey.get(cell.fix);
    return [
      shortTitle(cell.title, fix?.kind === 'package' ? fix.name : undefined),
      `${t(`sev.${cell.severity}`)}, ${cell.ruleId}`,
      ...(fix === undefined ? [] : [t('fix.closes', { fix: text.title(fix), n: fix.closes })]),
    ].join('\n');
  };
  const cell = (c: GateCell) => (
    <i
      key={c.id}
      data-id={c.id}
      data-s={c.severity}
      data-k={c.fix}
      data-tip={onOpen === undefined ? undefined : tip(c)}
      className={c.fix !== undefined && chosen.has(c.fix) ? 'gone' : undefined}
    />
  );
  const open = (lane: Lane) => (event: MouseEvent) => {
    const id = (event.target as HTMLElement).dataset['id'];
    const found = lane.cells.find((c) => c.id === id);
    if (found !== undefined) onOpen?.(found, lane);
  };

  return (
    <div
      ref={root}
      className={['lanes', onOpen === undefined ? 'plain' : '', props.className ?? '']
        .filter(Boolean)
        .join(' ')}
      style={style}
    >
      {sides.map(({ lane, stop, pass }) => (
        <div
          key={lane.id}
          className={statusOf(lane, chosen) === 'stopped' ? 'lane' : 'lane open'}
          data-lane={lane.id}
        >
          {props.name?.(lane)}
          {/* Pointer shortcut only: every finding is also a link in the tables below. */}
          <div className="track" aria-hidden="true" onClick={open(lane)}>
            <div className="cells a">{stop.map(cell)}</div>
            <span className="post" />
            <div className="cells b">{pass.map(cell)}</div>
          </div>
          {state && (
            <div className="lane-st">
              <LaneState lane={lane} chosen={chosen} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function LaneName(props: { lane: Lane; children?: ReactNode }): ReactElement {
  return (
    <div className="lane-name">
      {props.children ?? <b title={props.lane.label}>{props.lane.label}</b>}
      <small title={props.lane.sub}>{props.lane.sub}</small>
    </div>
  );
}

/** "Stopped, by 5 findings, was 9": answers to the plan. */
export function LaneState(props: { lane: Lane; chosen?: Chosen }): ReactElement {
  const { lane, chosen = NOTHING } = props;
  const { t } = useTranslation();
  const badge = useRef<HTMLSpanElement>(null);
  const status = statusOf(lane, chosen);
  const last = useRef(status);
  useLayoutEffect(() => {
    if (last.current !== status) pop(badge.current);
    last.current = status;
  }, [status]);

  const left = remaining(lane, chosen);
  let why: string;
  if (left.blocking > 0) why = t('gate.by', { count: left.blocking });
  else if (lane.scannerFailed === true) why = t('gate.byScanner');
  else if (left.total > 0) why = t('unit.warning', { count: left.total });
  else why = t('gate.clean');
  return (
    <>
      <span ref={badge} style={{ display: 'inline-block' }}>
        <GateBadge status={status} />
      </span>
      <small>
        {why}
        {left.blocking < lane.blocking && t('gate.before', { n: lane.blocking })}
      </small>
    </>
  );
}

/** Lights every cell that the same change closes. Direct on the page: it follows the pointer. */
function useHighlight(root: RefObject<HTMLElement | null>): {
  onPointerOver: (e: { target: EventTarget; pointerType: string }) => void;
  onPointerLeave: () => void;
} {
  const light = (key: string | undefined) => {
    for (const lanes of root.current?.querySelectorAll('.lanes') ?? []) {
      lanes.classList.toggle('hl', key !== undefined);
      for (const c of lanes.querySelectorAll<HTMLElement>('.cells i')) {
        c.classList.toggle('on', key !== undefined && c.dataset['k'] === key);
      }
    }
  };
  return {
    onPointerOver: (e) => {
      if (e.pointerType === 'touch') return;
      light((e.target as Element).closest<HTMLElement>('[data-k]')?.dataset['k']);
    },
    onPointerLeave: () => {
      light(undefined);
    },
  };
}

/** The gate with its plan next to it: the main piece of the overview and of the build tab. */
export function Instrument(props: {
  lanes: readonly Lane[];
  fixes: readonly Fix[];
  plan: PlanState;
  help: 'helpRepositories' | 'helpPipelines' | 'helpFiles';
  entrance: string;
  name: (lane: Lane) => ReactNode;
  onOpen: (cell: GateCell, lane: Lane) => void;
  /** Totals by severity, under the lanes. */
  legend: ReactNode;
}): ReactElement {
  const { lanes, plan } = props;
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const gate = useRef<HTMLDivElement>(null);
  const highlight = useHighlight(root);
  const hidden = lanes.reduce((n, l) => n + l.hidden.blocking + l.hidden.passing, 0);
  return (
    <div className="instrument" ref={root} {...highlight}>
      <div>
        <div className="scale-h">
          <span>{t('gate.stopsSide')}</span>
          <button
            type="button"
            className="replay"
            onClick={() => {
              if (gate.current !== null) arrive(gate.current);
            }}
          >
            <Icon name="play" />
            {t('gate.replay')}
          </button>
          <span>{t('gate.passesSide')}</span>
        </div>
        <Lanes
          ref={gate}
          lanes={lanes}
          fixes={props.fixes}
          chosen={plan.chosen}
          entrance={props.entrance}
          name={props.name}
          onOpen={props.onOpen}
        />
        <div className="keys">
          {props.legend}
          <span className="muted">
            {t('gate.legend')}
            {hidden > 0 && ` ${t('gate.hidden', { count: hidden })}`}
          </span>
        </div>
      </div>
      <Plan {...props} />
    </div>
  );
}

const SHORT_PLAN = 5;

function Plan(props: {
  lanes: readonly Lane[];
  fixes: readonly Fix[];
  plan: PlanState;
  help: 'helpRepositories' | 'helpPipelines' | 'helpFiles';
}): ReactElement {
  const { t } = useTranslation();
  const text = useFixText();
  const [all, setAll] = useState(false);
  const { plan } = props;
  // A package without a published fix cannot be planned: marking it would promise nothing real.
  const fixes = props.fixes.filter((f) => f.closes > 0);
  return (
    <section className="plan" aria-labelledby="plan-title">
      <h2 id="plan-title">{t('plan.title')}</h2>
      <p className="muted">{t(`plan.${props.help}`)}</p>
      <ul
        className={all ? 'all' : undefined}
        {...(all ? { tabIndex: 0, 'aria-label': t('plan.allLabel') } : {})}
      >
        {(all ? fixes : fixes.slice(0, SHORT_PLAN)).map((fix) => (
          <li key={fix.key} data-k={fix.key}>
            <label>
              <input
                type="checkbox"
                checked={plan.chosen.has(fix.key)}
                onChange={() => {
                  plan.toggle(fix.key);
                }}
              />
              <span>
                <b>{text.title(fix)}</b>
                <small>{text.detail(fix)}</small>
              </span>
              <span className="gain num">
                <b>{fix.closes}</b>
                <small>
                  {fix.unblocks > 0
                    ? t('plan.stops', { count: fix.unblocks })
                    : t('plan.onlyWarnings')}
                </small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {fixes.length > SHORT_PLAN && (
        <button
          type="button"
          className="btn link"
          aria-expanded={all}
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? t('plan.less') : t('plan.all', { n: fixes.length })}
        </button>
      )}
      <PlanSummary lanes={props.lanes} plan={plan} />
    </section>
  );
}

export function PlanSummary(props: { lanes: readonly Lane[]; plan: PlanState }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const { chosen, clear } = props.plan;
  const result = planResult(props.lanes, chosen);
  let title: string;
  if (props.lanes.length > 1) {
    title =
      result.opened.length > 0
        ? t('plan.opens', { names: format.list(result.opened.map((l) => l.label)) })
        : t('plan.noneOpens');
  } else if (!result.wasStopped) title = t('plan.alreadyOpen');
  else title = result.isStopped ? t('plan.stillClosed') : t('plan.gateOpens');
  return (
    <div className="plan-sum" role="status">
      {chosen.size === 0 ? (
        <span className="muted">{t('plan.nothing')}</span>
      ) : (
        <>
          <p>
            <b>{title}</b>
            <br />
            {t('plan.closed', { count: result.closed })} {t('plan.changes', { count: chosen.size })}
          </p>
          <button type="button" className="btn link" onClick={clear}>
            {t('plan.clear')}
          </button>
        </>
      )}
    </div>
  );
}

/** One pipeline: a lane per fix, each with its checkbox. */
export function FixLanes(props: {
  lane: Lane;
  fixes: readonly Fix[];
  plan: PlanState;
  entrance: string;
  onOpen: (cell: GateCell, lane: Lane) => void;
}): ReactElement {
  const text = useFixText();
  const root = useRef<HTMLDivElement>(null);
  const highlight = useHighlight(root);
  const { lane, fixes, plan } = props;
  // Findings without a published fix have no key: they stay in the gate, under their package.
  const lanes = fixes.map((fix): Lane => {
    const cells = lane.cells.filter((c) => c.group === fix.key);
    return {
      id: fix.key,
      label: text.title(fix),
      sub: text.detail(fix),
      cells,
      hidden: { blocking: 0, passing: 0 },
      closes: { [fix.key]: { blocking: fix.unblocks, total: fix.closes } },
      blocking: cells.filter((c) => c.blocks).length,
      total: cells.length,
    };
  });
  const byKey = new Map(fixes.map((f) => [f.key, f]));
  return (
    <div ref={root} {...highlight}>
      <Lanes
        lanes={lanes.filter((l) => l.cells.length > 0)}
        fixes={fixes}
        chosen={plan.chosen}
        rows={1}
        className="pick"
        state={false}
        entrance={props.entrance}
        onOpen={(cell) => {
          props.onOpen(cell, lane);
        }}
        name={(l) => (
          <label className="lane-pick" data-k={l.id}>
            <input
              type="checkbox"
              checked={plan.chosen.has(l.id)}
              disabled={byKey.get(l.id)?.closes === 0}
              onChange={() => {
                plan.toggle(l.id);
              }}
            />
            <span>
              <b title={l.label}>{l.label}</b>
              <small>{l.sub}</small>
            </span>
          </label>
        )}
      />
    </div>
  );
}
