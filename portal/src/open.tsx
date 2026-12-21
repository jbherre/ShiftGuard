// Which finding is open, and the list it was opened from, for the "next" and "previous" buttons.
import { Link, useNavigate } from '@tanstack/react-router';
import { createContext, use, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import type { FindingView, OpenFinding } from '@shiftguard/design';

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
