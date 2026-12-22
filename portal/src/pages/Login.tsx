import { useLocation, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Lanes, liveGate, type Lane, type LiveGate } from '@shiftguard/design';
import { SEVERITIES } from '@shiftguard/core/report-schema';
import { loginUrl } from '../api.js';
import { Brand, Preferences } from '../Shell.js';

// A public page: the drawing is invented and says nothing about real findings.
const COVER: Lane[] = [
  [5, 18, 22, 6, 0],
  [1, 9, 12, 8, 2],
  [0, 5, 16, 10, 0],
  [0, 0, 9, 14, 3],
].map((counts, lane) => ({
  id: String(lane),
  label: '',
  hidden: { blocking: 0, passing: 0 },
  closes: {},
  blocking: (counts[0] ?? 0) + (counts[1] ?? 0),
  total: 1,
  cells: SEVERITIES.flatMap((severity, s) =>
    Array.from({ length: counts[s] ?? 0 }, (_, i) => ({
      id: `${String(lane)}-${severity}-${String(i)}`,
      severity,
      blocks: s < 2,
      title: '',
      ruleId: '',
      group: '',
    })),
  ),
}));

export function Login(): ReactElement {
  const { t } = useTranslation();
  const { login } = useSearch({ strict: false });
  const { href } = useLocation();
  const stage = useRef<HTMLDivElement>(null);
  const live = useRef<LiveGate>(undefined);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    document.title = 'ShiftGuard';
    if (stage.current === null) return;
    const gate = liveGate(stage.current);
    live.current = gate;
    return () => gate?.stop();
  }, []);

  return (
    <div className="band login">
      <header className="top">
        <Brand />
        <Preferences />
      </header>
      <main className="login-in">
        <h1>{t('login.title')}</h1>
        {login === 'failed' && (
          <p className="login-err" role="alert">
            <Icon name="warn" />
            {t('login.failed')}
          </p>
        )}
        <p>{t('login.text')}</p>
        <a className="btn" href={loginUrl(login === 'failed' ? '/' : href)}>
          {t('login.button')}
        </a>
        <p className="small">{t('login.help')}</p>
      </main>
      <div className="stage" ref={stage}>
        <Lanes lanes={COVER} state={false} />
        <button
          type="button"
          className="replay"
          onClick={() => {
            live.current?.pause(!paused);
            setPaused(!paused);
          }}
        >
          <Icon name={paused ? 'play' : 'pause'} />
          {t(paused ? 'login.resume' : 'login.pause')}
        </button>
      </div>
    </div>
  );
}
