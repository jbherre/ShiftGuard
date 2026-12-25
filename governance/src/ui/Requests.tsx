import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Note,
  RequestViews,
  RequestsTable,
  StateBox,
  rowsOf,
  useFormat,
  type RequestView,
} from '@shiftguard/design';
import { rowOf } from '../registry.js';
import { Title, useHub, useOpenRequest } from './parts.js';

export function RequestsPage(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const { snapshot, go, now } = useHub();
  const open = useOpenRequest();
  const all = snapshot.records.map((r) => rowOf(r, snapshot, now));
  const counts = {
    waiting: rowsOf(all, 'waiting').length,
    mine: rowsOf(all, 'mine').length,
    all: all.length,
  };
  const [chosen, setView] = useState<RequestView>();
  const view = chosen ?? (counts.waiting > 0 ? 'waiting' : 'all');
  const rows = rowsOf(all, view);
  const ask = (
    <button
      type="button"
      className="btn"
      onClick={() => {
        go({ page: 'findings' });
      }}
    >
      {t('gov.newButton')}
    </button>
  );
  const names = new Map(
    snapshot.findings.map((f) => [f.target.repository.toLowerCase(), f.repositoryName]),
  );
  return (
    <>
      <div className="stackup">
        <Title>
          {counts.waiting > 0 ? t('req.waiting', { count: counts.waiting }) : t('req.title')}
        </Title>
        <p className="g-lead">{t('gov.whoText')}</p>
        {all.length > 0 && <div>{ask}</div>}
      </div>
      {snapshot.ignored.length > 0 && (
        <Note>{t('gov.ignored', { list: format.list(snapshot.ignored) })}</Note>
      )}
      {snapshot.errors.length > 0 && (
        <Note>{t('gov.errors', { list: format.list(snapshot.errors) })}</Note>
      )}
      {all.length === 0 ? (
        <StateBox icon="doc" title={t('req.noneTitle')} action={ask}>
          {t('req.noneText')}
        </StateBox>
      ) : (
        <div>
          <div className="filters">
            <RequestViews value={view} counts={counts} onChange={setView} />
          </div>
          {rows.length > 0 ? (
            <>
              <div className="count">
                <p role="status">{t('req.count', { count: rows.length })}</p>
              </div>
              <RequestsTable
                rows={rows}
                label={t('req.title')}
                open={open}
                repository={(id) => names.get(id.toLowerCase()) ?? id.split('/').at(-1) ?? id}
              />
            </>
          ) : (
            <StateBox
              icon="check"
              title={t(view === 'mine' ? 'req.noneMineTitle' : 'req.noneWaitingTitle')}
            >
              {t(view === 'mine' ? 'req.noneText' : 'req.noneWaitingText')}
            </StateBox>
          )}
          {snapshot.truncated && <p className="muted">{t('gov.truncated')}</p>}
        </div>
      )}
    </>
  );
}
