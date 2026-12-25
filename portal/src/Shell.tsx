import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useLocation } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Icon,
  Loading,
  Logo,
  StateBox,
  TipLayer,
  saveSetting,
  setLanguage,
  switchTheme,
} from '@shiftguard/design';
import { namesOf, repositoryNames } from './adapt.js';
import {
  DEMO,
  loginUrl,
  meQuery,
  pipelinesQuery,
  repositoriesQuery,
  requestsQuery,
  signOut,
  type Me,
} from './api.js';
import { can } from '@shiftguard/core/roles';
import { SampleBanner, useFreshData } from './data-source.js';
import { CommandPalette } from './CommandPalette.js';
import { dropDrafts, dropWithOthers } from './drafts.js';
import { FindingDrawer } from './FindingDrawer.js';
import { OpenProvider } from './open.js';
import { Login } from './pages/Login.js';

/** Decides what an address shows: the cover, a closed session, an account without role, or it. */
export function Shell(): ReactElement {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  const { href } = useLocation();
  // Someone was here on this visit: the session ended, it is not a first entry.
  const [hadSession, setHadSession] = useState(false);
  if (!hadSession && me.data != null) setHadSession(true);

  if (me.isPending) {
    return (
      <main className="alone">
        <Loading />
      </main>
    );
  }
  // A failed check in the background does not take the page away.
  if (me.isError && me.data === undefined) {
    return (
      <Alone>
        <StateBox
          level={1}
          icon="warn"
          alert
          title={t('state.failedTitle')}
          action={
            <button type="button" className="btn" onClick={() => void me.refetch()}>
              {t('state.retry')}
            </button>
          }
        >
          {t('state.failedText')}
        </StateBox>
      </Alone>
    );
  }
  if (me.data === null) {
    if (!hadSession) return <Login />;
    return (
      <Alone>
        <StateBox
          level={1}
          icon="clock"
          alert
          title={t('state.expiredTitle')}
          action={
            <a className="btn" href={loginUrl(href)}>
              {t('login.button')}
            </a>
          }
        >
          {t('state.expiredText')}
        </StateBox>
      </Alone>
    );
  }
  if (me.data.roles.length === 0) {
    return (
      <Alone>
        <StateBox
          level={1}
          icon="doc"
          title={t('state.noRoleTitle')}
          action={<SignOut me={me.data} className="btn sec" />}
        >
          {t('state.noRoleText')}
        </StateBox>
      </Alone>
    );
  }
  return (
    <OpenProvider>
      <SignedIn me={me.data} />
    </OpenProvider>
  );
}

function Alone(props: { children: ReactNode }): ReactElement {
  return (
    <>
      <header className="band">
        <div className="top">
          <Brand />
          <Preferences />
        </div>
      </header>
      <main className="alone">{props.children}</main>
    </>
  );
}

export function Brand(): ReactElement {
  return (
    <span className="brand" translate="no">
      <Logo />
      ShiftGuard
    </span>
  );
}

/** Theme and language: also on the cover, before signing in. */
export function Preferences(): ReactElement {
  const { t, i18n } = useTranslation();
  const other = i18n.language === 'es' ? 'en' : 'es';
  return (
    <div className="prefs">
      <button
        type="button"
        className="tool"
        lang={other}
        aria-label={t('nav.language')}
        onClick={() => void setLanguage(other)}
      >
        {t('nav.languageShort')}
      </button>
      <button
        type="button"
        className="tool"
        aria-label={t('nav.theme')}
        onClick={(e) => {
          switchTheme(e.currentTarget, () => {
            const { dataset } = document.documentElement;
            const theme = dataset['theme'] === 'dark' ? 'light' : 'dark';
            dataset['theme'] = theme;
            saveSetting('sg-theme', theme);
          });
        }}
      >
        <Icon name="theme" />
      </button>
    </div>
  );
}

function SignOut(props: { me: Me; className: string; compact?: boolean }): ReactElement {
  const { t } = useTranslation();
  const client = useQueryClient();
  const leave = async () => {
    try {
      const location = await signOut(props.me);
      dropDrafts();
      window.location.assign(location);
    } catch {
      // Nothing was closed, or it already was: asking again who is signed in tells which.
      await client.invalidateQueries({ queryKey: meQuery.queryKey });
    }
  };
  return (
    <button
      type="button"
      className={props.className}
      onClick={() => void leave()}
      {...(props.compact === true
        ? { 'aria-label': t('nav.signOut'), title: t('nav.signOut') }
        : {})}
    >
      {props.compact === true ? <Icon name="out" /> : t('nav.signOut')}
    </button>
  );
}

const NAV = [
  { to: '/', icon: 'home', text: 'nav.overview' },
  { to: '/repositories', icon: 'repo', text: 'repo.title' },
  { to: '/findings', icon: 'find', text: 'find.title' },
  { to: '/requests', icon: 'doc', text: 'req.title' },
  { to: '/audit', icon: 'clock', text: 'audit.title', needs: 'audit:read' },
  { to: '/admin', icon: 'admin', text: 'admin.nav', needs: 'portal:manage' },
] as const;
/** The page of one repository or pipeline belongs to the list. */
const INSIDE: Partial<Record<string, string>> = {
  '/repository': '/repositories',
  '/pipeline': '/repositories',
  '/request': '/requests',
  '/request-new': '/requests',
};

function SignedIn(props: { me: Me }): ReactElement {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const pipelines = useQuery(pipelinesQuery);
  const [searching, setSearching] = useState(false);
  const repositories = repositoryNames(useQuery(repositoriesQuery).data ?? []);
  const waiting = (useQuery(requestsQuery).data ?? []).filter((r) => r.waitsForMe).length;
  const entries = NAV.filter((n) => !('needs' in n) || can(props.me.roles, n.needs));
  const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
  const role = props.me.roles.at(-1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      setSearching((open) => !open);
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(dropWithOthers, []);
  useFreshData(props.me);

  // A new page starts at its content for keyboards and screen readers, as a page load would.
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current !== pathname) document.getElementById('main')?.focus({ preventScroll: true });
    last.current = pathname;
  }, [pathname]);

  return (
    <>
      <a className="skip" href="#main">
        {t('nav.skip')}
      </a>
      <header className="band">
        <div className="top">
          <Link to="/" className="brand" translate="no" viewTransition>
            <Logo />
            ShiftGuard
          </Link>
          <nav className="menu" aria-label={t('nav.main')}>
            {entries.map(({ to, icon, text }) => {
              const here = (INSIDE[pathname] ?? pathname) === to;
              return (
                <Link key={to} to={to} viewTransition aria-current={here ? 'page' : undefined}>
                  <Icon name={icon} />
                  {t(text)}
                  {to === '/requests' && waiting > 0 && (
                    <b>
                      <span aria-hidden="true">{waiting}</span>
                      <span className="vh">{t('req.badge', { count: waiting })}</span>
                    </b>
                  )}
                </Link>
              );
            })}
          </nav>
          <button
            type="button"
            className="ask"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => {
              setSearching(true);
            }}
          >
            <Icon name="find" />
            <span>{t('nav.search')}</span>
            <kbd>{mac ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <Preferences />
          {!DEMO && (
            <>
              <p className="who">
                <b>{props.me.email}</b>
                {role !== undefined && <span>{t(`role.${role}`)}</span>}
              </p>
              <SignOut me={props.me} className="tool" compact />
            </>
          )}
        </div>
      </header>
      {props.me.data === 'sample' && <SampleBanner me={props.me} />}
      <Outlet />
      <FindingDrawer repositories={repositories} pipelines={namesOf(pipelines.data ?? [])} />
      {searching && (
        <CommandPalette
          names={repositories}
          onClose={() => {
            setSearching(false);
          }}
        />
      )}
      <TipLayer />
    </>
  );
}
