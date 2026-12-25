import { use, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FullScreenContext,
  HostFrame,
  Loading,
  Note,
  PageBody,
  StateBox,
} from '@shiftguard/design';
import { SectionMenu, type Entry, type SectionLinks } from '../../../ui/src/shared/section.js';
import type { Backend } from '../ports.js';
import { load, rowOf, type Cache, type Snapshot } from '../registry.js';
import { AuditPage } from './Audit.js';
import { AgainPage, FindingsPage, NewPage } from './Ask.js';
import { HubProvider, Page, useErrorText, type Hub, type Place } from './parts.js';
import { RequestPage } from './Request.js';
import { RequestsPage } from './Requests.js';
import { SetupPage } from './Setup.js';

export type Tab = Exclude<Entry, 'overview'>;
const TAB_OF: Record<Place['page'], Tab> = {
  requests: 'requests',
  request: 'requests',
  again: 'requests',
  findings: 'findings',
  new: 'findings',
  audit: 'audit',
  setup: 'setup',
};

export function App(props: {
  backend: Backend;
  onReady?: () => void;
  now?: Date;
  /** The section of the menu of Azure DevOps, and which of its entries was opened. */
  section?: { links: SectionLinks | undefined; opened: Tab };
}): ReactElement {
  const { backend, onReady, now: fixed, section } = props;
  const opened = section?.opened ?? 'requests';
  const screen = use(FullScreenContext);
  const { t } = useTranslation();
  const say = useErrorText();
  const [cache] = useState<Cache>(() => new Map());
  const [place, setPlace] = useState<Place>({ page: opened });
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
  // The menu of Azure DevOps marks the entry that was opened. While it can be seen, another entry is
  // another page; in full screen it is not there, and changing in place is faster.
  const show = (entry: Entry): boolean => {
    if (entry === 'overview' || (screen?.on === false && entry !== opened)) return false;
    go({ page: entry });
    return true;
  };
  const hub = useMemo(
    (): Hub | undefined => data && { backend, ...data, go, reload },
    [backend, data, go, reload],
  );

  const tab = TAB_OF[place.page];
  const waiting =
    hub?.snapshot.records.filter((r) => rowOf(r, hub.snapshot, hub.now).waitsForMe).length ?? 0;
  // One frame for every state, so that the menu does not move under the pointer when data arrives.
  return (
    <HubProvider value={hub}>
      <HostFrame
        menu={<SectionMenu links={section?.links} current={tab} waiting={waiting} onGo={show} />}
        end={
          hub !== undefined && (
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
          )
        }
      >
        {hub !== undefined && failed !== undefined && (
          <div className="g-failed">
            <Note tone="bad" alert>
              <b>{t('gov.failedTitle')}.</b> {say(failed)}
            </Note>
          </div>
        )}
        {hub === undefined ? (
          <PageBody lead={<h1>{t(`host.nav.${tab}`)}</h1>}>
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
        ) : hub.snapshot.setup === 'ready' || place.page === 'setup' ? (
          <Current key={visit} place={place} />
        ) : (
          <Page key={visit} title={t(`host.nav.${tab}`)}>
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
