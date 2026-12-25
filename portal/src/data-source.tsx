// Real or sample data: what an administrator chose to see in this session.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@shiftguard/design';
import type { Role } from '@shiftguard/core/roles';
import { DEMO, become, meQuery, setData, type DataSource, type Me } from './api.js';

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

/** After a change of data or of person, here or in another tab, nothing loaded before stays. */
export function useFreshData({ data, email }: Me): void {
  const now = `${data} ${email}`;
  const client = useQueryClient();
  const shown = useRef(now);
  useLayoutEffect(() => {
    if (shown.current === now) return;
    shown.current = now;
    void client.resetQueries({ predicate: (q) => q.queryKey[0] !== meQuery.queryKey[0] });
  }, [client, now]);
}

/** On every page while it lasts, so a sample is never taken for the real thing. */
export function SampleBanner(props: { me: Me }): ReactElement {
  const { t } = useTranslation();
  const change = useDataSource(props.me);
  if (DEMO) return <DemoBanner me={props.me} />;
  return (
    <div className="sample" role="status">
      <Icon name="warn" />
      <p>{t(change.isError ? 'admin.changeFailed' : 'admin.banner')}</p>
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
    </div>
  );
}

const PEOPLE = ['Developer', 'SecurityApprover', 'RiskOwner'] as const satisfies readonly Role[];

/** Asking and approving need different people: here the visitor can be each of them. */
function DemoBanner(props: { me: Me }): ReactElement {
  const { t } = useTranslation();
  const client = useQueryClient();
  return (
    <div className="sample">
      <Icon name="warn" />
      <p>{t('demo.text')}</p>
      <label className="as">
        {t('demo.as')}
        <select
          value={props.me.roles[0]}
          onChange={(e) => {
            const role = PEOPLE[e.target.selectedIndex];
            if (role === undefined) return;
            void become(role).then(() => client.invalidateQueries({ queryKey: meQuery.queryKey }));
          }}
        >
          {PEOPLE.map((role) => (
            <option key={role} value={role}>
              {t(`role.${role}`)}
            </option>
          ))}
        </select>
      </label>
      <a className="btn sm" href={PROJECT} target="_blank" rel="noopener noreferrer">
        {t('admin.project')}
      </a>
    </div>
  );
}
