import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading, StateBox } from '@shiftguard/design';
import type { Backend } from '../ports.js';
import { load, type Cache, type Snapshot } from '../registry.js';
import { AuditPage } from './Audit.js';
import { AgainPage, FindingsPage, NewPage } from './Ask.js';
import { HubProvider, useErrorText, type Hub, type Place } from './parts.js';
import { RequestPage } from './Request.js';
import { RequestsPage } from './Requests.js';
import { SetupPage } from './Setup.js';

const TABS = ['requests', 'findings', 'audit', 'setup'] as const;
const TAB_OF: Record<Place['page'], (typeof TABS)[number]> = {
  requests: 'requests',
  request: 'requests',
  again: 'requests',
  findings: 'findings',
  new: 'findings',
  audit: 'audit',
  setup: 'setup',
};

export function App(props: { backend: Backend; onReady?: () => void; now?: Date }): ReactElement {
  const { backend, onReady, now: fixed } = props;
  const { t } = useTranslation();
  const say = useErrorText();
  const [cache] = useState<Cache>(() => new Map());
  const [place, setPlace] = useState<Place>({ page: 'requests' });
  const [visit, setVisit] = useState(0);
  const [data, setData] = useState<{ snapshot: Snapshot; now: Date }>();
  const [failed, setFailed] = useState<unknown>();
  const [busy, setBusy] = useState(true);

  const reload = useCallback(async () => {
    const now = fixed ?? new Date();
    setBusy(true);
    try {
      setData({ snapshot: await load(backend, cache, now), now });
      setFailed(undefined);
    } catch (error) {
      setFailed(error);
    } finally {
      setBusy(false);
    }
  }, [backend, cache, fixed]);
  useEffect(() => {
    void Promise.resolve()
      .then(reload)
      .finally(() => onReady?.());
  }, [reload, onReady]);

  const go = useCallback((next: Place) => {
    setPlace(next);
    setVisit((n) => n + 1);
  }, []);
  const hub = useMemo(
    (): Hub | undefined => data && { backend, ...data, go, reload },
    [backend, data, go, reload],
  );

  if (hub === undefined) {
    return (
      <div className="host">
        <main>
          {busy ? (
            <Loading label={t('host.loading')} />
          ) : (
            <StateBox
              level={1}
              icon="warn"
              alert
              title={t('gov.failedTitle')}
              action={
                <button type="button" className="btn sm" onClick={() => void reload()}>
                  {t('state.retry')}
                </button>
              }
            >
              {say(failed)}
            </StateBox>
          )}
        </main>
      </div>
    );
  }
  const ready = hub.snapshot.setup === 'ready';
  return (
    <HubProvider value={hub}>
      <div className="host">
        <nav className="g-nav" aria-label={t('gov.menu')}>
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-current={TAB_OF[place.page] === tab ? 'page' : undefined}
              onClick={() => {
                go({ page: tab });
              }}
            >
              {t(`gov.nav.${tab}`)}
            </button>
          ))}
          <button
            type="button"
            className="btn sec sm"
            aria-disabled={busy}
            onClick={() => {
              if (!busy) void reload();
            }}
          >
            {t(busy ? 'host.loading' : 'gov.refresh')}
          </button>
        </nav>
        <main key={visit}>
          {failed !== undefined && (
            <div className="note bad" role="alert">
              <div>
                <b>{t('gov.failedTitle')}.</b> {say(failed)}
              </div>
            </div>
          )}
          {ready || place.page === 'setup' ? (
            <Current place={place} />
          ) : (
            <StateBox
              level={1}
              icon="doc"
              title={t('gov.notReadyTitle')}
              action={
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    go({ page: 'setup' });
                  }}
                >
                  {t('gov.openSetup')}
                </button>
              }
            >
              {t('gov.notReadyText')}
            </StateBox>
          )}
        </main>
      </div>
    </HubProvider>
  );
}

function Current(props: { place: Place }): ReactElement {
  const { place } = props;
  switch (place.page) {
    case 'requests':
      return <RequestsPage />;
    case 'request':
      return <RequestPage id={place.id} sent={place.sent} />;
    case 'new':
      return <NewPage finding={place.finding} />;
    case 'again':
      return <AgainPage id={place.id} />;
    case 'findings':
      return <FindingsPage />;
    case 'audit':
      return <AuditPage />;
    case 'setup':
      return <SetupPage />;
  }
}
