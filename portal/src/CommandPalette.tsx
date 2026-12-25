import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '@shiftguard/core/roles';
import { Icon, shortTitle, type IconName } from '@shiftguard/design';
import { findingId, pipelineName, repositoryName, type Names } from './adapt.js';
import { meQuery, pipelinesQuery, repositoriesQuery, requestsQuery, searchQuery } from './api.js';
import { useOpenFinding } from './open.js';

interface Hit {
  key: string;
  icon: IconName;
  title: string;
  detail: string;
  stale?: boolean;
  go: () => void;
}

/** Search everything with the keyboard. Not animated: people open it many times a day. */
export function CommandPalette(props: { names: Names; onClose: () => void }): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const openFinding = useOpenFinding();
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [current, setCurrent] = useState(0);
  const needle = text.trim().toLowerCase();
  const repositories = useQuery(repositoriesQuery);
  const pipelines = useQuery(pipelinesQuery);
  const requests = useQuery(requestsQuery);
  const { data: me } = useQuery(meQuery);
  const [asked, setAsked] = useState('');
  const findings = useQuery(searchQuery(asked));
  // Until the answer to this text arrives, the list shows the one before: Enter must not pick it.
  const isStale = asked !== needle || findings.isPlaceholderData;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // The rest answers at once; the server is asked when the person stops typing.
  useEffect(() => {
    const timer = setTimeout(setAsked, 200, needle);
    return () => {
      clearTimeout(timer);
    };
  }, [needle]);

  const pages = [
    { title: t('nav.overview'), to: '/' },
    { title: t('repo.title'), to: '/repositories' },
    { title: t('find.title'), to: '/findings' },
    { title: t('req.title'), to: '/requests' },
    ...(me != null && can(me.roles, 'audit:read')
      ? [{ title: t('audit.title'), to: '/audit' } as const]
      : []),
  ] as const;
  const has = (value: string) => value.toLowerCase().includes(needle);
  const hits: Hit[] = [
    ...(repositories.data ?? [])
      .filter((r) => r.name !== undefined && has(r.name))
      .slice(0, 6)
      .map((r): Hit => ({
        key: r.id,
        icon: 'repo',
        title: repositoryName(r),
        detail: t('repo.name'),
        go: () => void navigate({ to: '/repository', search: { id: r.id } }),
      })),
    ...(pipelines.data ?? [])
      .filter((p) => has(pipelineName(p)))
      .slice(0, 6)
      .map((p): Hit => ({
        key: `pipeline ${p.pipeline}`,
        icon: 'pipe',
        title: pipelineName(p),
        detail: t('pipe.name'),
        go: () => void navigate({ to: '/pipeline', search: { id: p.pipeline } }),
      })),
    ...(needle.length < 2 ? [] : (requests.data ?? []))
      .filter((r) => has(r.id))
      .slice(0, 6)
      .map((r): Hit => ({
        key: r.id,
        icon: 'doc',
        title: r.id,
        detail: t(`req.phase.${r.phase}`),
        go: () => void navigate({ to: '/request', search: { id: r.id } }),
      })),
    ...pages
      .filter((p) => has(p.title))
      .map((p): Hit => ({
        key: p.to,
        icon: 'home',
        title: p.title,
        detail: t('nav.page'),
        go: () => void navigate({ to: p.to }),
      })),
    ...(needle.length < 2 ? [] : (findings.data ?? [])).map((f): Hit => ({
      key: findingId(f.pipeline, f.fingerprint),
      icon: 'find',
      title: shortTitle(f.title, f.packageName),
      detail: `${f.ruleId}, ${props.names.get(f.repository ?? '') ?? f.pipeline}`,
      go: () => {
        openFinding(findingId(f.pipeline, f.fingerprint), []);
      },
    })),
  ];
  const at = Math.min(current, Math.max(0, hits.length - 1));
  const pick = (hit: Hit | undefined) => {
    if (hit === undefined || hit.stale === true) return;
    dialog.current?.close();
    hit.go();
  };

  return (
    <dialog
      ref={dialog}
      className="cmd"
      aria-label={t('nav.searchAll')}
      onClose={props.onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div className="cmd-in">
        <Icon name="find" />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="cmd-list"
          aria-autocomplete="list"
          aria-activedescendant={hits.length > 0 ? `cmd-${String(at)}` : undefined}
          aria-label={t('nav.searchAll')}
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          placeholder={t('nav.searchHint')}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCurrent(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              pick(hits[at]);
            }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setCurrent((at + step + hits.length) % Math.max(1, hits.length));
          }}
        />
      </div>
      {hits.length > 0 && (
        <ul id="cmd-list" role="listbox" aria-label={t('nav.results')}>
          {hits.map((hit, i) => (
            <li
              key={hit.key}
              id={`cmd-${String(i)}`}
              role="option"
              aria-selected={i === at}
              onClick={() => {
                pick(hit);
              }}
            >
              <Icon name={hit.icon} />
              <span>{hit.title}</span>
              <small>{hit.detail}</small>
            </li>
          ))}
        </ul>
      )}
      {hits.length === 0 && (
        <p className="cmd-none muted" role="status">
          {t(isStale || findings.isFetching ? 'nav.searching' : 'nav.noResults')}
        </p>
      )}
    </dialog>
  );
}
