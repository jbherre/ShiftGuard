import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '@shiftguard/core/roles';
import { Section, StateBox, useFormat } from '@shiftguard/design';
import { pipelineName } from '../adapt.js';
import { adminQuery, meQuery, type Me } from '../api.js';
import { useDataSource } from '../data-source.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { NotFound } from './Pipeline.js';

export function AdminPage(): ReactElement {
  const { data: me } = useQuery(meQuery);
  // The API refuses it too: this only avoids a page that cannot load.
  return me != null && can(me.roles, 'portal:manage') ? <Admin me={me} /> : <NotFound />;
}

function Admin(props: { me: Me }): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useQuery(adminQuery);
  const title = t('admin.title');
  if (query.data === undefined) return <Waiting title={title} query={query} />;
  const { pipelines } = query.data;
  return (
    <Page title={title} lead={<LeadRow title={title} />}>
      <DataChoice me={props.me} />
      <Section title={t('admin.connected')} help={t('admin.connectedHelp')}>
        {pipelines.length === 0 ? (
          <StateBox icon="pipe" title={t('admin.connectedNone')} />
        ) : (
          <div className="wrap">
            <table className="stack" aria-label={t('admin.connected')}>
              <thead>
                <tr>
                  <th scope="col">{t('pipe.name')}</th>
                  <th scope="col">{t('repo.name')}</th>
                  <th scope="col" className="r">
                    {t('find.title')}
                  </th>
                  <th scope="col">{t('admin.lastReport')}</th>
                </tr>
              </thead>
              <tbody>
                {pipelines.map((p) => (
                  <tr key={p.pipeline}>
                    <td>
                      <b>{pipelineName(p)}</b>
                      <small>{p.repository.project}</small>
                    </td>
                    <td data-l={t('repo.name')}>
                      {p.repository.name ?? (
                        <>
                          {t('repo.unknown')}
                          <small>{t('repo.unknownHelp')}</small>
                        </>
                      )}
                    </td>
                    <td className="r num" data-l={t('find.title')}>
                      {format.number(p.active)}
                    </td>
                    <td data-l={t('admin.lastReport')}>
                      {format.ago(p.generatedAt)}
                      <small>{t('page.build', { id: p.buildId })}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </Page>
  );
}

function DataChoice(props: { me: Me }): ReactElement {
  const { t } = useTranslation();
  const change = useDataSource(props.me);
  const chosen = change.isPending ? change.variables : props.me.data;
  return (
    <Section title={t('admin.data')} help={t('admin.dataHelp')}>
      <fieldset className="choice" disabled={change.isPending}>
        <legend className="vh">{t('admin.data')}</legend>
        {(['real', 'sample'] as const).map((source) => (
          <label key={source}>
            <input
              type="radio"
              name="data"
              checked={chosen === source}
              aria-describedby={`data-${source}`}
              onChange={() => {
                change.mutate(source);
              }}
            />
            <span>
              <b>{t(`admin.${source}`)}</b>
              <small id={`data-${source}`}>{t(`admin.${source}Help`)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {change.isError && <p role="alert">{t('admin.changeFailed')}</p>}
    </Section>
  );
}
