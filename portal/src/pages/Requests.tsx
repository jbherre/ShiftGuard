import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  REQUEST_PHASES,
  RequestViews,
  RequestsTable,
  Select,
  StateBox,
  rowsOf,
  type RequestPhase,
  type RequestView,
} from '@shiftguard/design';
import { repositoryNames } from '../adapt.js';
import { repositoriesQuery, requestsQuery } from '../api.js';
import { requestLink } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';

export function RequestsPage(): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const search = useSearch({ from: '/requests' });
  const query = useQuery(requestsQuery);
  const names = repositoryNames(useQuery(repositoriesQuery).data ?? []);
  const title = t('req.title');
  if (query.data === undefined) {
    return <Waiting title={title} query={query} failed={t('req.failedTitle')} />;
  }

  const all = query.data;
  const counts = {
    waiting: rowsOf(all, 'waiting').length,
    mine: rowsOf(all, 'mine').length,
    all: all.length,
  };
  const view = search.view ?? (counts.waiting > 0 ? 'waiting' : 'all');
  const inView = rowsOf(all, view);
  const rows = inView.filter((r) => search.state === undefined || r.phase === search.state);
  const show = (next: { view?: RequestView; state?: RequestPhase | undefined }) => {
    void navigate({
      to: '/requests',
      search: { view, state: search.state, ...next },
      replace: true,
      resetScroll: false,
    });
  };
  return (
    <Page
      title={title}
      lead={
        <LeadRow title={counts.waiting > 0 ? t('req.waiting', { count: counts.waiting }) : title}>
          {t('req.help')}
        </LeadRow>
      }
    >
      {all.length === 0 ? (
        <StateBox icon="doc" title={t('req.noneTitle')} action={<SeeFindings />}>
          {t('req.noneText')}
        </StateBox>
      ) : (
        <div>
          <div className="filters">
            <RequestViews
              value={view}
              counts={counts}
              onChange={(next) => {
                show({ view: next });
              }}
            />
            <Select<RequestPhase | ''>
              label={t('find.status')}
              value={search.state ?? ''}
              options={[
                ['', t('req.views.all')],
                ...REQUEST_PHASES.map((p) => [p, t(`req.phase.${p}`)] as const),
              ]}
              onChange={(state) => {
                show({ state: state === '' ? undefined : state });
              }}
            />
          </div>
          {rows.length > 0 ? (
            <>
              <div className="count">
                <p role="status">{t('req.count', { count: rows.length })}</p>
              </div>
              <RequestsTable
                rows={rows}
                label={title}
                open={requestLink}
                repository={(id) => names.get(id) ?? id}
              />
            </>
          ) : inView.length > 0 ? (
            <StateBox
              icon="find"
              title={t('req.noneStateTitle')}
              action={
                <button
                  type="button"
                  className="btn sec sm"
                  onClick={() => {
                    show({ state: undefined });
                  }}
                >
                  {t('req.seeAll')}
                </button>
              }
            >
              {t('req.noneStateText')}
            </StateBox>
          ) : view === 'mine' ? (
            <StateBox icon="doc" title={t('req.noneMineTitle')} action={<SeeFindings />}>
              {t('req.noneText')}
            </StateBox>
          ) : (
            <StateBox icon="check" title={t('req.noneWaitingTitle')}>
              {t('req.noneWaitingText')}
            </StateBox>
          )}
        </div>
      )}
      {all.length > 0 && (
        <p>
          <Link to="/accepted-risk">{t('risk.link')}</Link>
        </p>
      )}
      {/* Also without any: they may come from another installation. */}
      <p>
        <Link to="/transfer">{t('transfer.link')}</Link>
      </p>
    </Page>
  );
}

function SeeFindings(): ReactElement {
  const { t } = useTranslation();
  return (
    <Link className="btn sec sm" to="/findings">
      {t('req.seeFindings')}
    </Link>
  );
}
