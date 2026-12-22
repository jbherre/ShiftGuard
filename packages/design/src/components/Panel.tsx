import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isPrerelease, upgradesFrom, type Fix, type FixKind } from '@shiftguard/core/fixes';
import { safeHttpsUrl } from '@shiftguard/core/report-schema';
import { useFormat } from '../format.js';
import { shortTitle, type FindingView } from '../gate.js';
import { Due, Location } from './Findings.js';
import { Icon } from './Icon.js';
import { Badge, SeverityLabel } from './Severity.js';

export interface Position {
  index: number;
  total: number;
  onMove: (step: 1 | -1) => void;
}

/**
 * Side panel on a native dialog: the browser keeps the focus inside, closes it with Escape and
 * gives the focus back. J and K go to the next and previous finding.
 */
export function Drawer(props: {
  open: boolean;
  label: string;
  title: ReactNode;
  position?: Position | undefined;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}): ReactElement {
  const { open, position, onClose } = props;
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  // While it slides away it keeps showing what it had.
  const [shown, setShown] = useState({ title: props.title, children: props.children });
  if (open && (shown.children !== props.children || shown.title !== props.title)) {
    setShown({ title: props.title, children: props.children });
  }

  useEffect(() => {
    const d = dialog.current;
    if (d === null) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    if (!open || position === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as Element).matches('input, textarea, select')) return;
      const key = e.key.toLowerCase();
      if (key === 'j' && position.index < position.total - 1) position.onMove(1);
      if (key === 'k' && position.index > 0) position.onMove(-1);
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
    };
  }, [open, position]);

  const move = (step: 1 | -1) => {
    const [name, key, icon] =
      step === 1
        ? ([t('detail.next'), 'J', 'down'] as const)
        : ([t('detail.previous'), 'K', 'up'] as const);
    const target = (position?.index ?? 0) + step;
    const outside = target < 0 || target >= (position?.total ?? 0);
    return (
      <button
        type="button"
        className={outside ? 'x off' : 'x'}
        disabled={outside}
        aria-label={name}
        aria-keyshortcuts={key}
        title={`${name} (${key})`}
        onClick={() => position?.onMove(step)}
      >
        <Icon name={icon} />
      </button>
    );
  };

  return (
    <dialog
      ref={dialog}
      className={`drawer ${props.className ?? ''}`.trim()}
      aria-label={props.label}
      onClose={() => {
        if (open) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="d-head">
        <span className="muted">{shown.title}</span>
        <span className="d-nav">
          {position !== undefined && (
            <>
              <span className="muted num">
                {t('detail.position', { n: position.index + 1, total: position.total })}
              </span>
              {move(-1)}
              {move(1)}
            </>
          )}
          <button type="button" className="x" aria-label={t('detail.close')} onClick={onClose}>
            <Icon name="x" />
          </button>
        </span>
      </div>
      {shown.children}
    </dialog>
  );
}

export interface FindingDetails {
  description?: string | undefined;
  helpUri?: string | undefined;
  cwe?: readonly string[] | undefined;
  score?: number | undefined;
  /** Correction of its group, over every active finding. */
  fix?: Fix | undefined;
}

/** The body of the panel, the same in the portal and inside Azure DevOps. */
export function FindingBody(props: {
  finding: FindingView;
  details: FindingDetails;
  repository?: ReactNode;
  pipeline?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}): ReactElement {
  const { finding: f, details } = props;
  const { t } = useTranslation();
  const format = useFormat();
  // Only https links from scanner reports are followed.
  const help = safeHttpsUrl(details.helpUri);
  const code = safeHttpsUrl(f.codeUrl);
  const fact = (name: string, value: ReactNode) =>
    value === undefined ? null : (
      <>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </>
    );
  const date = (iso: string | undefined) => (iso === undefined ? undefined : format.date(iso));
  return (
    <div className="d-body">
      <div className="d-title">
        <p className="scan">
          <SeverityLabel severity={f.severity} />
          <FindingState finding={f} />
        </p>
        <h2>{shortTitle(f.title, f.packageName)}</h2>
      </div>
      {f.status !== 'fixed' && <HowToFix finding={f} fix={details.fix} />}
      <section>
        <h3>{t('detail.facts')}</h3>
        <dl className="facts">
          {f.file !== undefined && fact(t('detail.where'), <Location finding={f} />)}
          {fact(t('repo.name'), props.repository)}
          {fact(t('pipe.name'), props.pipeline)}
          {f.packageName !== undefined &&
            fact(t('detail.package'), `${f.packageName} ${f.installedVersion ?? ''}`)}
          {fact(t('detail.appeared'), date(f.firstSeen))}
          {fact(t('detail.reopened'), date(f.reopenedAt))}
          {f.firstSeen !== undefined && fact(t('find.due'), <Due finding={f} />)}
          {details.score !== undefined && fact('CVSS', details.score.toFixed(1))}
          {details.cwe !== undefined && fact(t('detail.cwe'), details.cwe.join(', '))}
          {fact(
            t('detail.fingerprint'),
            <code translate="no">{f.id.slice(f.id.lastIndexOf('~') + 1)}</code>,
          )}
        </dl>
      </section>
      {details.description !== undefined && details.description !== '' && (
        <section>
          <h3>{t('detail.description')}</h3>
          {/* Scanners write in English, whatever the language of the page. */}
          <p lang="en">{details.description}</p>
        </section>
      )}
      {props.children}
      {(help !== undefined || code !== undefined || props.actions !== undefined) && (
        <div className="d-act">
          {props.actions}
          {code !== undefined && (
            <a className="btn" href={code} target="_blank" rel="noopener noreferrer">
              {t('repo.viewCode')} <Icon name="link" />
            </a>
          )}
          {help !== undefined && (
            <a className="btn sec" href={help} target="_blank" rel="noopener noreferrer">
              {t('detail.advisory')} <Icon name="link" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function FindingState(props: { finding: FindingView }): ReactElement {
  const { t } = useTranslation();
  const { status, blocks } = props.finding;
  if (status === 'fixed') {
    return (
      <Badge tone="ok" icon="check">
        {t('gate.fixed')}
      </Badge>
    );
  }
  if (status === 'suppressed') {
    return (
      <Badge tone="off" icon="doc">
        {t('gate.excepted')}
      </Badge>
    );
  }
  return blocks ? (
    <Badge tone="fail" icon="stop">
      {t('gate.stopsBuild')}
    </Badge>
  ) : (
    <Badge tone="warn" icon="warn">
      {t('gate.passesWarning')}
    </Badge>
  );
}

function HowToFix(props: { finding: FindingView; fix: Fix | undefined }): ReactElement {
  const { finding: f, fix } = props;
  const { t } = useTranslation();
  const format = useFormat();
  const file = f.file ?? f.ruleId;

  let good = false;
  let title: string;
  let text: string;
  let together: string | undefined;
  if (f.packageName !== undefined) {
    const upgrades = upgradesFrom(f.installedVersion, f.fixedVersion);
    const to = upgrades.find((v) => !isPrerelease(v)) ?? upgrades[0];
    if (to === undefined) {
      title = t('detail.noFix');
      text = t('detail.noFixHelp');
    } else {
      good = true;
      title =
        f.installedVersion === undefined
          ? t('detail.upgradeTo', { name: f.packageName, to })
          : t('detail.upgrade', { name: f.packageName, from: f.installedVersion, to });
      const others = upgrades.filter((v) => v !== to);
      text = [
        others.length > 0 ? t('detail.alsoIn', { list: format.list(others) }) : '',
        f.file === undefined ? '' : t('detail.changeIn', { file: f.file }),
      ]
        .join(' ')
        .trim();
      if (fix?.to !== undefined && fix.closes > 1) {
        const { closes, total } = fix;
        together = t('detail.allAtOnce', { to: fix.to, closes, total, name: f.packageName });
      }
    }
  } else {
    const kind: Exclude<FixKind, 'package'> =
      f.tool === 'gitleaks' ? 'secret' : f.tool === 'opengrep' ? 'code' : 'config';
    title = t(`detail.${kind}`, { file });
    text = kind === 'secret' ? t('detail.secretHelp') : t('detail.recheck', { rule: f.ruleId });
  }
  return (
    <section>
      <h3>{t('detail.how')}</h3>
      <div className={good ? 'fixbox' : 'fixbox none'}>
        <p>{title}</p>
        {text !== '' && <p>{text}</p>}
        {together !== undefined && <p className="also">{together}</p>}
      </div>
    </section>
  );
}
