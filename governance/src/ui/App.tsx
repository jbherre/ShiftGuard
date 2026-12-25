import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { HostFrame, Loading, Note, PageBody, StateBox } from '@shiftguard/design';
import type { Backend } from '../ports.js';
import { load, rowOf, type Cache, type Snapshot } from '../registry.js';
import { AuditPage } from './Audit.js';
import { AgainPage, FindingsPage, NewPage } from './Ask.js';
import { HubProvider, Page, useErrorText, type Hub, type Place } from './parts.js';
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
      <HostFrame name={t('gov.title')}>
        <PageBody lead={<h1>{t('gov.nav.requests')}</h1>}>
          {busy ? (
            <Loading label={t('host.loading')} />
          ) : (
            <StateBox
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
        </PageBody>
      </HostFrame>
    );
  }
  const ready = hub.snapshot.setup === 'ready';
  const waiting = hub.snapshot.records.filter(
    (r) => rowOf(r, hub.snapshot, hub.now).waitsForMe,
  ).length;
  return (
    <HubProvider value={hub}>
      <HostFrame
        name={t('gov.title')}
        menu={
          <nav className="menu" aria-label={t('gov.menu')}>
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
                {tab === 'requests' && waiting > 0 && (
                  <b>
                    <span aria-hidden="true">{waiting}</span>
                    <span className="vh">{t('req.badge', { count: waiting })}</span>
                  </b>
                )}
              </button>
            ))}
          </nav>
        }
        end={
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
        }
      >
        {failed !== undefined && (
          <div className="g-failed">
            <Note tone="bad" alert>
              <b>{t('gov.failedTitle')}.</b> {say(failed)}
            </Note>
          </div>
        )}
        {ready || place.page === 'setup' ? (
          <Current key={visit} place={place} />
        ) : (
          <Page key={visit} title={t(`gov.nav.${TAB_OF[place.page]}`)}>
            <StateBox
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
          </Page>
        )}
      </HostFrame>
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
