import { useQuery } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '@shiftguard/core/roles';
import { AuditTable, StateBox, useFormat } from '@shiftguard/design';
import { auditQuery, meQuery } from '../api.js';
import { requestLink } from '../open.js';
import { LeadRow, Page, Waiting } from '../Page.js';
import { NotFound } from './Pipeline.js';

export function AuditPage(): ReactElement {
  const { data: me } = useQuery(meQuery);
  // The API refuses it too: this only avoids a page that cannot load.
  return me != null && can(me.roles, 'audit:read') ? <Audit /> : <NotFound />;
}

function Audit(): ReactElement {
  const { t } = useTranslation();
  const format = useFormat();
  const query = useQuery(auditQuery);
  const title = t('audit.title');
  if (query.data === undefined) {
    return <Waiting title={title} query={query} failed={t('audit.failedTitle')} />;
  }
  const { items, limit } = query.data;
  return (
    <Page
      title={title}
      lead={<LeadRow title={title}>{t('audit.help', { n: format.number(limit) })}</LeadRow>}
    >
      {items.length === 0 ? (
        <StateBox icon="clock" title={t('audit.none')}>
          {t('audit.noneText')}
        </StateBox>
      ) : (
        <AuditTable events={items} open={requestLink} />
      )}
    </Page>
  );
}
