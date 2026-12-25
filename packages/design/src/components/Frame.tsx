import { createContext, use, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Logo } from './Icon.js';

/** What every page has: the dark band with its message, and the content under it. */
export function PageBody(props: { lead: ReactNode; children?: ReactNode }): ReactElement {
  return (
    <main id="main" tabIndex={-1}>
      <div className="band lead">{props.lead}</div>
      <div className="body">{props.children}</div>
    </main>
  );
}

/** Only where the page around the view can be hidden. */
export const FullScreenContext = createContext<{ on: boolean; toggle: () => void } | undefined>(
  undefined,
);

/** A view inside Azure DevOps, which already says who the person is and the language. */
export function HostFrame(props: {
  name?: string;
  menu?: ReactNode;
  end?: ReactNode;
  children: ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  const screen = use(FullScreenContext);
  return (
    <div className="host">
      <header className="band">
        <div className="top">
          <span className="brand" translate="no">
            <Logo />
            <span>{props.name ?? 'ShiftGuard'}</span>
          </span>
          {props.menu}
          {(props.end !== undefined || screen !== undefined) && (
            <div className="end">
              {props.end}
              {screen !== undefined && (
                <button type="button" className="btn sec sm full" onClick={screen.toggle}>
                  <Icon name={screen.on ? 'shrink' : 'grow'} />
                  <span>{t(screen.on ? 'host.fullOff' : 'host.fullOn')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </header>
      {props.children}
    </div>
  );
}
