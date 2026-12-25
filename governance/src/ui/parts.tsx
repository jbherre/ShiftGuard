import { createContext, use, useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CONFIG_REPOSITORY } from '@shiftguard/core/governance';
import { requestProblem } from '@shiftguard/design';
import { codeOf } from '../actions.js';
import { AdoError, type Backend } from '../ports.js';
import type { Snapshot } from '../registry.js';

/** Where the person is. There are no addresses: the hub lives in a frame of Azure DevOps. */
export type Place =
  | { page: 'requests' | 'findings' | 'audit' | 'setup' }
  | { page: 'request'; id: string; sent?: 'submit' | 'resubmit' }
  | { page: 'new'; finding: string }
  | { page: 'again'; id: string };

export interface Hub {
  backend: Backend;
  snapshot: Snapshot;
  go: (place: Place) => void;
  /** Reads everything again; the page stays until the new data arrives. */
  reload: () => Promise<void>;
  now: Date;
}
const HubContext = createContext<Hub | undefined>(undefined);
export const HubProvider = HubContext;

export function useHub(): Hub {
  const hub = use(HubContext);
  if (hub === undefined) throw new Error('Outside the hub');
  return hub;
}

/** The title of the page takes the focus, as when a page loads. */
export function Title(props: { children: ReactNode }): ReactElement {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  return (
    <h1 ref={title} tabIndex={-1}>
      {props.children}
    </h1>
  );
}

export function useErrorText(): (error: unknown) => string {
  const { t } = useTranslation();
  return (error) => {
    const code = codeOf(error);
    if (code !== undefined) return t(`req.error.${requestProblem(code)}`);
    if (error instanceof AdoError && [401, 403].includes(error.status)) {
      return t('gov.signIn', { repository: CONFIG_REPOSITORY });
    }
    return error instanceof Error ? error.message : String(error);
  };
}

export function PullLink(props: { id: number }): ReactElement {
  const { t } = useTranslation();
  const { backend } = useHub();
  return (
    <a href={backend.pullUrl(props.id)} target="_blank" rel="noopener noreferrer">
      {t('gov.pull', { id: props.id })}
    </a>
  );
}

export function useOpenRequest(): (id: string, title: ReactNode) => ReactNode {
  const { go } = useHub();
  return (id, title) => (
    <button
      type="button"
      className="row"
      onClick={() => {
        go({ page: 'request', id });
      }}
    >
      {title}
    </button>
  );
}
