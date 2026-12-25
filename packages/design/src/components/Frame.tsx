import type { ReactElement, ReactNode } from 'react';
import { Logo } from './Icon.js';

/** What every page has: the dark band with its message, and the content under it. */
export function PageBody(props: { lead: ReactNode; children?: ReactNode }): ReactElement {
  return (
    <main id="main" tabIndex={-1}>
      <div className="band lead">{props.lead}</div>
      <div className="body">{props.children}</div>
    </main>
  );
}

/** A view inside Azure DevOps, which already says who the person is and the language. */
export function HostFrame(props: {
  name?: string;
  menu?: ReactNode;
  end?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <div className="host">
      <header className="band">
        <div className="top">
          <span className="brand" translate="no">
            <Logo />
            <span>{props.name ?? 'ShiftGuard'}</span>
          </span>
          {props.menu}
          {props.end !== undefined && <div className="end">{props.end}</div>}
        </div>
      </header>
      {props.children}
    </div>
  );
}
