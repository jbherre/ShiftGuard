import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { TARGET_DAYS, type SeverityCounts, type TimeToFix } from '@shiftguard/core/metrics';
import { SEVERITIES, type Severity } from '@shiftguard/core/report-schema';
import { useFormat } from '../format.js';
import { ticks } from '../gate.js';
import { growOnView, roll } from '../motion.js';
import { Icon } from './Icon.js';
import { SeverityLabel } from './Severity.js';

/** A number that rolls to its new value when it changes. */
export function Roll(props: { value: number }): ReactElement {
  const now = useRef<HTMLSpanElement>(null);
  const last = useRef(props.value);
  useLayoutEffect(() => {
    if (last.current !== props.value && now.current !== null) {
      roll(now.current, last.current, props.value);
    }
    last.current = props.value;
  }, [props.value]);
  return (
    <span className="roll">
      <span ref={now} className="roll-now">
        {props.value}
      </span>
    </span>
  );
}

function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const e = ref.current;
    if (e === null) return;
    setWidth(e.clientWidth);
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => {
      setWidth(e.clientWidth);
    });
    observer.observe(e);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}

export interface TrendPoint {
  /** YYYY-MM-DD */
  day: string;
  counts: SeverityCounts;
}

type TrendLabel = 'trend.label' | 'risk.trendLabel';

const CHART = { height: 280, left: 30, right: 6, top: 20, bottom: 26 };
const CHARTED = ['critical', 'high', 'medium', 'low'] as const;
const severe = (c: SeverityCounts) => c.critical + c.high;

/** A bar with only its outer end rounded. */
function bar(x: number, y: number, w: number, h: number, end?: 'up' | 'down'): string {
  const n = (v: number) => v.toFixed(2);
  if (end === undefined) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
  const r = Math.min(4, h, w / 2);
  return end === 'up'
    ? `M${n(x)} ${n(y + h)}V${n(y + r)}q0 ${n(-r)} ${n(r)} ${n(-r)}h${n(w - 2 * r)}q${n(r)} 0 ${n(r)} ${n(r)}V${n(y + h)}z`
    : `M${n(x)} ${n(y)}h${n(w)}V${n(y + h - r)}q0 ${n(r)} ${n(-r)} ${n(r)}h${n(2 * r - w)}q${n(-r)} 0 ${n(-r)} ${n(-r)}z`;
}

/** Findings on each side of the gate, per day. The same numbers are in the table view. */
export function Trend(props: {
  points: readonly TrendPoint[];
  title: string;
  /** What it counts, when it is not the findings of the gate. */
  help?: string;
  label?: TrendLabel;
}): ReactElement {
  const { points } = props;
  const { t } = useTranslation();
  const [table, setTable] = useState(false);
  return (
    <section className="trend">
      <div className="sec-h">
        <h2>{props.title}</h2>
        {points.length > 0 && (
          <button
            type="button"
            className="btn link"
            onClick={() => {
              setTable(!table);
            }}
          >
            {t(table ? 'trend.asChart' : 'trend.asTable')}
          </button>
        )}
      </div>
      <p className="muted sec-help">
        {props.help ?? t(points.length > 0 ? 'trend.help' : 'trend.empty')}
      </p>
      {points.length > 0 &&
        (table ? <TrendTable points={points} /> : <TrendChart points={points} label={props.label ?? 'trend.label'} />)}
    </section>
  );
}

function TrendTable(props: { points: readonly TrendPoint[] }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="wrap tall" tabIndex={0} role="group" aria-label={t('trend.asTable')}>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('trend.day')}</th>
            {SEVERITIES.map((s) => (
              <th key={s} scope="col" className="r">
                {t(`sev.${s}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...props.points].reverse().map((p) => (
            <tr key={p.day}>
              <td>{format.date(p.day)}</td>
              {SEVERITIES.map((s) => (
                <td key={s} className="r num">
                  {format.number(p.counts[s])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TrendChart(props: { points: readonly TrendPoint[]; label: TrendLabel }): ReactElement {
  const { points } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const [box, width] = useWidth();
  useEffect(
    () =>
      box.current === null || width === 0 ? undefined : growOnView(box.current, '.bars', 'Y', 14),
    // Once, when there is something to draw: resizing the window does not repeat it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [width === 0],
  );

  const { height, left, right, top, bottom } = CHART;
  const up = Math.max(1, ...points.map((p) => severe(p.counts)));
  const down = Math.max(1, ...points.map((p) => p.counts.medium + p.counts.low));
  const unit = (height - top - bottom - 8) / (up + down);
  const zero = top + 4 + up * unit;
  const step = Math.max(1, (width - left - right) / points.length);
  const barWidth = Math.min(24, Math.max(3, step - (width < 500 ? 2 : 7)));
  const marks = ticks(Math.max(up, down));
  const lines = [...marks.filter((v) => v <= up), ...marks.filter((v) => v <= down).map((v) => -v)];
  const every = Math.max(1, Math.ceil(70 / step));
  const first = points[0];
  const last = points.at(-1);

  return (
    <div ref={box}>
      <div className="legend">
        {CHARTED.map((s) => (
          <SeverityLabel key={s} severity={s} />
        ))}
      </div>
      {width > 0 && first !== undefined && last !== undefined && (
        <svg
          className="chart"
          role="img"
          height={height}
          width={width}
          aria-label={t(props.label, {
            from: format.date(first.day),
            to: format.date(last.day),
            a: severe(first.counts),
            b: severe(last.counts),
          })}
        >
          {lines.map((v) => (
            <g key={v}>
              <line
                className="grid"
                x1={left}
                x2={width - right}
                y1={zero - v * unit}
                y2={zero - v * unit}
              />
              <text x={left - 6} y={zero - v * unit + 4} textAnchor="end">
                {format.number(Math.abs(v))}
              </text>
            </g>
          ))}
          {points.map((p, i) => {
            const x = left + i * step + (step - barWidth) / 2;
            const c = p.counts;
            const [critical, high] = [c.critical * unit, c.high * unit];
            const [medium, low] = [c.medium * unit, c.low * unit];
            const isLast = i === points.length - 1;
            // Under the last bar when it fits, else against the edge.
            const atEdge = isLast && step < 60;
            const labelled = isLast || (i % every === 0 && points.length - 1 - i >= every);
            const shapes: [Severity, number, number, 'up' | 'down' | undefined][] = [
              ['high', zero - 2 - high, high, c.critical === 0 ? 'up' : undefined],
              ['critical', zero - (high > 0 ? 4 : 2) - high - critical, critical, 'up'],
              ['medium', zero + 2, medium, c.low === 0 ? 'down' : undefined],
              ['low', zero + (medium > 0 ? 4 : 2) + medium, low, 'down'],
            ];
            return (
              <g key={p.day} className="day">
                <g className="bars" style={{ transformOrigin: `0 ${String(zero)}px` }}>
                  {shapes
                    .filter(([, , h]) => h > 0)
                    .map(([s, y, h, end]) => (
                      <path key={s} data-s={s} d={bar(x, y, barWidth, h, end)} />
                    ))}
                </g>
                {labelled && (
                  <text
                    x={atEdge ? width - right : x + barWidth / 2}
                    y={height - 4}
                    textAnchor={atEdge ? 'end' : 'middle'}
                  >
                    {format.short(p.day)}
                  </text>
                )}
                <rect
                  className="hit"
                  x={left + i * step}
                  y={top - 8}
                  width={step}
                  height={height - top - bottom + 12}
                  data-tip={[
                    format.long(p.day),
                    t('trend.severe', { n: format.number(severe(c)) }),
                    ...CHARTED.map((s) => `${t(`sev.${s}`)}: ${format.number(c[s])}`),
                  ].join('\n')}
                />
              </g>
            );
          })}
          <line className="base" x1={left} x2={width - right} y1={zero} y2={zero} />
        </svg>
      )}
    </div>
  );
}

/** Average days to fix against the target of each severity. */
export function TimeToFixChart(props: {
  times: Partial<Record<Severity, TimeToFix>>;
  days: number;
}): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const root = useRef<HTMLDivElement>(null);
  useEffect(
    () => (root.current === null ? undefined : growOnView(root.current, '.sla-bar span', 'X', 70)),
    [],
  );
  return (
    <section>
      <div className="sec-h">
        <h2>{t('sla.title')}</h2>
      </div>
      <p className="muted sec-help">{t('sla.help', { days: props.days })}</p>
      <div className="sla" ref={root}>
        {CHARTED.map((s) => {
          const target = TARGET_DAYS[s] ?? 0;
          const time = props.times[s];
          const mean = time === undefined ? undefined : Math.round(time.meanDays * 10) / 10;
          const late = mean !== undefined && mean > target;
          const days = mean === undefined ? t('sla.none') : t('unit.day', { count: mean });
          return (
            <div
              key={s}
              className="sla-row"
              data-tip={[
                t(`sev.${s}`),
                mean === undefined ? days : t('sla.mean', { n: days }),
                t('sla.target', { n: t('unit.day', { count: target }) }),
                t('sla.fixed', { n: format.number(time?.fixed ?? 0) }),
              ].join('\n')}
            >
              <div className="sla-top">
                <SeverityLabel severity={s} />
                <span className="num">
                  {late ? (
                    <span className="st fail">
                      <Icon name="warn" />
                      {days}
                    </span>
                  ) : (
                    <b className={mean === undefined ? 'muted' : undefined}>{days}</b>
                  )}{' '}
                  <span className="muted">{t('sla.of', { n: target })}</span>
                </span>
              </div>
              <div className={late ? 'sla-bar late' : 'sla-bar'}>
                {mean !== undefined && (
                  // The target sits at two thirds of the bar, so being late has room to show.
                  <span style={{ width: `${String(Math.min(100, (mean / target) * 66.66))}%` }} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface HistoryScan {
  id: string;
  label: string;
  at: string;
  blocking: number;
  failed: boolean;
}

/** Findings that stopped each of the latest scans, oldest first. */
export function History(props: { scans: readonly HistoryScan[] }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const root = useRef<HTMLOListElement>(null);
  useEffect(() => (root.current === null ? undefined : growOnView(root.current, 'i', 'Y', 28)), []);
  const max = Math.max(1, ...props.scans.map((s) => s.blocking));
  return (
    <div>
      <ol className="hist" ref={root}>
        {props.scans.map((s, i) => (
          <li
            key={s.id}
            aria-current={i === props.scans.length - 1 ? 'true' : undefined}
            data-tip={[
              t('history.build', { id: s.label }),
              format.time(s.at),
              s.blocking > 0
                ? t('history.stops', { count: s.blocking })
                : t(s.failed ? 'gate.byScanner' : 'gate.passes'),
            ].join('\n')}
          >
            <i
              className={s.failed ? 'bad' : undefined}
              style={{ height: s.blocking > 0 ? 14 + (s.blocking / max) * 50 : 8 }}
            />
            <span className="num">{format.number(s.blocking)}</span>
          </li>
        ))}
      </ol>
      <p className="muted">{t('history.help')}</p>
    </div>
  );
}

/** The gate in one table row: widths by severity, with the post between both sides. */
export function MiniGate(props: {
  counts: SeverityCounts;
  blocking: number;
  threshold: string;
  max: number;
}): ReactElement {
  const { t } = useTranslation();
  const total = SEVERITIES.reduce((n, s) => n + props.counts[s], 0);
  if (total === 0) return <span className="muted">{t('pipe.noFindings')}</span>;
  // The post goes after the last severity that stops: -1 when the policy only reports.
  const post = SEVERITIES.findIndex((s) => s === props.threshold);
  return (
    <span
      className="mini"
      role="img"
      aria-label={t('gate.mini', { blocking: props.blocking, passing: total - props.blocking })}
    >
      {post === -1 && <b />}
      {SEVERITIES.flatMap((s, i) => [
        props.counts[s] > 0 ? (
          <i
            key={s}
            data-s={s}
            style={{ width: `${String((props.counts[s] / Math.max(1, props.max)) * 82)}%` }}
          />
        ) : null,
        i === post ? <b key="post" /> : null,
      ])}
    </span>
  );
}
