// Real or sample data: what an administrator chose to see in this session.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@shiftguard/design';
import { DEMO, meQuery, setData, type DataSource, type Me } from './api.js';

const PROJECT = 'https://github.com/jbherre/ShiftGuard';

export function useDataSource(me: Me) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (source: DataSource) => setData(me, source),
    onSuccess: ({ data }) => {
      client.setQueryData(meQuery.queryKey, { ...me, data });
    },
  });
}

/** After a change, here or in another tab, nothing loaded before stays on the page. */
export function useFreshData(data: DataSource): void {
  const client = useQueryClient();
  const shown = useRef(data);
  useLayoutEffect(() => {
    if (shown.current === data) return;
    shown.current = data;
    void client.resetQueries({ predicate: (q) => q.queryKey[0] !== meQuery.queryKey[0] });
  }, [client, data]);
}

/** On every page while it lasts, so a sample is never taken for the real thing. */
export function SampleBanner(props: { me: Me }): ReactElement {
  const { t } = useTranslation();
  const change = useDataSource(props.me);
  return (
    <div className="sample" role="status">
      <Icon name="warn" />
      <p>{t(DEMO ? 'admin.demo' : change.isError ? 'admin.changeFailed' : 'admin.banner')}</p>
      {DEMO ? (
        <a className="btn sm" href={PROJECT} target="_blank" rel="noopener noreferrer">
          {t('admin.project')}
        </a>
      ) : (
        <button
          type="button"
          className="btn sm"
          disabled={change.isPending}
          onClick={() => {
            change.mutate('real');
          }}
        >
          {t('admin.back')}
        </button>
      )}
    </div>
  );
}
