import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { repositoryNames } from '../adapt.js';
import { repositoriesQuery } from '../api.js';
import { Explorer } from '../Explorer.js';
import { LeadRow, Page } from '../Page.js';
import { toFilters, toSearch } from '../search.js';

export function FindingsPage(): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const search = useSearch({ from: '/findings' });
  const repositories = useQuery(repositoriesQuery);
  const title = t('find.title');
  return (
    <Page title={title} lead={<LeadRow title={title}>{t('page.findingsHelp')}</LeadRow>}>
      <Explorer
        filters={toFilters(search)}
        names={repositoryNames(repositories.data ?? [])}
        onChange={(filters) => {
          void navigate({
            to: '/findings',
            search: toSearch(filters),
            replace: true,
            resetScroll: false,
          });
        }}
      />
    </Page>
  );
}
