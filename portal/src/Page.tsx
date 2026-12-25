import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading, StateBox } from '@shiftguard/design';

/** The dark band with the main message, and the content under it. */
export function Page(props: { title: string; lead: ReactNode; children: ReactNode }): ReactElement {
  useEffect(() => {
    document.title = `${props.title} | ShiftGuard`;
  }, [props.title]);
  return (
    <main id="main" tabIndex={-1}>
      <div className="band lead">{props.lead}</div>
      <div className="body">{props.children}</div>
    </main>
  );
}

export function LeadRow(props: { title: ReactNode; children?: ReactNode }): ReactElement {
  return (
    <div className="lead-row">
      <h1>{props.title}</h1>
      {props.children !== undefined && <p>{props.children}</p>}
    </div>
  );
}

/** The two states every page shares while it has nothing to show. */
export function Waiting(props: {
  title: string;
  query: Pick<UseQueryResult, 'isError' | 'refetch'>;
  /** What could not be loaded; the findings, if not said. */
  failed?: string;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <Page title={props.title} lead={<LeadRow title={props.title} />}>
      {props.query.isError ? <Failed retry={() => void props.query.refetch()} /> : <Loading />}
    </Page>
  );
  function Failed(p: { retry: () => void }): ReactElement {
    return (
      <StateBox
        icon="warn"
        alert
        title={props.failed ?? t('state.failedTitle')}
        action={
          <button type="button" className="btn sm" onClick={p.retry}>
            {t('state.retry')}
          </button>
        }
      >
        {t('state.failedText')}
      </StateBox>
    );
  }
}
