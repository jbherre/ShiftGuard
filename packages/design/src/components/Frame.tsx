import { createContext, use, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { setLanguage } from '../i18n.js';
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

/** Goes to the other language, and remembers it. */
export function LanguageButton(props: { className: string }): ReactElement {
  const { t, i18n } = useTranslation();
  const other = i18n.language === 'es' ? 'en' : 'es';
  return (
    <button
      type="button"
      className={props.className}
      lang={other}
      aria-label={t('nav.language')}
      onClick={() => void setLanguage(other)}
    >
      {t('nav.languageShort')}
    </button>
  );
}

/** A view inside Azure DevOps, which already says who the person is. */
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
          <div className="end">
            {props.end}
            <LanguageButton className="btn sec sm" />
            {screen !== undefined && (
              <button type="button" className="btn sec sm full" onClick={screen.toggle}>
                <Icon name={screen.on ? 'shrink' : 'grow'} />
                <span>{t(screen.on ? 'host.fullOff' : 'host.fullOn')}</span>
              </button>
            )}
          </div>
        </div>
      </header>
      {props.children}
    </div>
  );
}
