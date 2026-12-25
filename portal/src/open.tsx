// Which finding is open, and the list it was opened from, for the "next" and "previous" buttons.
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { createContext, use, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { FindingView, OpenFinding, OpenRequest, RequestTarget } from '@shiftguard/design';
import { findingId, repositoryNames } from './adapt.js';
import { repositoriesQuery } from './api.js';

interface OpenState {
  order: readonly string[];
  setOrder: (ids: readonly string[]) => void;
}
const OpenContext = createContext<OpenState>({ order: [], setOrder: () => undefined });

export function OpenProvider(props: { children: ReactNode }): ReactElement {
  const [order, setOrder] = useState<readonly string[]>([]);
  const value = useMemo(() => ({ order, setOrder }), [order]);
  return <OpenContext value={value}>{props.children}</OpenContext>;
}

export const useOrder = () => use(OpenContext).order;

/** Opens the panel over the current page: the address changes, so it can be shared. */
export function useOpenFinding(): (id: string, order?: readonly string[]) => void {
  const { setOrder } = use(OpenContext);
  const navigate = useNavigate();
  return (id, order) => {
    if (order !== undefined) setOrder(order);
    void navigate({
      to: '.',
      search: (now) => ({ ...now, finding: id }),
      resetScroll: false,
      // Going from one to the next is one step: Back closes the panel.
      replace: order === undefined,
    });
  };
}

/** Links of a table to its findings. */
export function useFindingLinks(findings: readonly FindingView[]): OpenFinding {
  const { setOrder } = use(OpenContext);
  return (finding, title) => (
    <Link
      className="row"
      to="."
      search={(now) => ({ ...now, finding: finding.id })}
      resetScroll={false}
      onClick={() => {
        setOrder(findings.map((f) => f.id));
      }}
    >
      {title}
    </Link>
  );
}

export const requestLink: OpenRequest = (id, title) => (
  <Link className="row" to="/request" search={{ id }}>
    {title}
  </Link>
);

/** Opens the finding of a request in the side panel, over the page of the request. */
export function SeeFinding(props: { target: RequestTarget }): ReactElement {
  const { t } = useTranslation();
  const { pipeline, fingerprint } = props.target;
  const { setOrder } = use(OpenContext);
  return (
    <Link
      to="."
      search={(now) => ({ ...now, finding: findingId(pipeline, fingerprint) })}
      resetScroll={false}
      onClick={() => {
        setOrder([]);
      }}
    >
      {t('req.openFinding')}
    </Link>
  );
}

/** The name of a repository, with its page while it reports. */
export function RepositoryName(props: { id: string }): ReactElement {
  const name = repositoryNames(useQuery(repositoriesQuery).data ?? []).get(props.id);
  if (name === undefined) return <span>{props.id}</span>;
  return (
    <Link to="/repository" search={{ id: props.id }}>
      {name}
    </Link>
  );
}
