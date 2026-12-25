// The ShiftGuard section of the menu of a project. Its entries come from two extensions, so each view
// also has this menu: in full screen the one of Azure DevOps is hidden.
import * as SDK from 'azure-devops-extension-sdk';
import type { ILocationService } from 'azure-devops-extension-api';
import type { MouseEvent, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { readSetting, saveSetting } from '@shiftguard/design';

/** Each entry is a hub: `extension.contribution`, as in the two vss-extension.json. */
const HUBS = {
  overview: 'shiftguard.shiftguard-hub',
  requests: 'shiftguard-governance.governance-hub',
  findings: 'shiftguard-governance.governance-findings',
  audit: 'shiftguard-governance.governance-audit',
  setup: 'shiftguard-governance.governance-setup',
} as const;
export type Entry = keyof typeof HUBS;
export const ENTRIES = Object.keys(HUBS) as Entry[];

export interface SectionLinks {
  hrefs: Readonly<Record<Entry, string>>;
  /** Changes the page of Azure DevOps, not only this frame. */
  open: (href: string) => void;
}

/** Resource area of the core API: its address is the one of the organization. */
const CORE_AREA = '79134c72-4a58-4b42-976c-04e7115f32bf';
export async function organizationUrl(): Promise<string> {
  const locations = await SDK.getService<ILocationService>('ms.vss-features.location-service');
  return locations.getResourceAreaLocation(CORE_AREA);
}

export function linksOf(
  organization: string,
  project: string,
  publisher: string,
  open: (href: string) => void,
): SectionLinks {
  const base = `${organization.replace(/\/+$/, '')}/${encodeURIComponent(project)}/_apps/hub/${publisher}.`;
  return {
    hrefs: {
      overview: base + HUBS.overview,
      requests: base + HUBS.requests,
      findings: base + HUBS.findings,
      audit: base + HUBS.audit,
      setup: base + HUBS.setup,
    },
    open,
  };
}

export async function loadSection(project: string): Promise<SectionLinks> {
  const [organization, navigation] = await Promise.all([
    organizationUrl(),
    SDK.getService<{ navigate: (url: string) => void }>('ms.vss-features.host-navigation-service'),
  ]);
  return linksOf(organization, project, SDK.getExtensionContext().publisherId, (href) => {
    navigation.navigate(href);
  });
}

/** The entry that a contribution of these extensions is, by its full id. */
export function entryOf(contribution: string): Entry | undefined {
  return ENTRIES.find((entry) => contribution.endsWith(`.${HUBS[entry]}`));
}

const seenKey = (organization: string) => `shiftguard.governance.${organization}`;
/**
 * Asking which extensions are installed needs a permission that nothing else here needs. The views of
 * one publisher share the storage of the browser, so Governance leaves a note when it opens.
 */
export const noteGovernance = (organization: string): void => {
  saveSetting(seenKey(organization), 'on');
};
export const sawGovernance = (organization: string): boolean =>
  readSetting(seenKey(organization)) === 'on';

/** A click with a modifier opens another tab: the browser already knows how. */
const plain = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function SectionLink(props: {
  links: SectionLinks;
  entry: Entry;
  className?: string;
  children: string;
}): ReactElement {
  const { links, entry } = props;
  return (
    <a
      className={props.className}
      href={links.hrefs[entry]}
      onClick={(e) => {
        if (!plain(e)) return;
        e.preventDefault();
        links.open(links.hrefs[entry]);
      }}
    >
      {props.children}
    </a>
  );
}

export function SectionMenu(props: {
  links: SectionLinks | undefined;
  entries?: readonly Entry[];
  current: Entry;
  /** Exceptions that wait for the person. */
  waiting?: number;
  /** Shows the entry without leaving the page. False when it has to be opened as a page. */
  onGo?: (entry: Entry) => boolean;
}): ReactElement {
  const { t } = useTranslation();
  const { links, current, waiting = 0, onGo } = props;
  // Without addresses, only what this same view can show.
  const entries = (props.entries ?? ENTRIES).filter((e) => links !== undefined || e !== 'overview');
  return (
    <nav className="menu" aria-label={t('host.menu')}>
      {entries.map((entry) => {
        const content = (
          <>
            {t(`host.nav.${entry}`)}
            {entry === 'requests' && waiting > 0 && (
              <b>
                <span aria-hidden="true">{waiting}</span>
                <span className="vh">{t('req.badge', { count: waiting })}</span>
              </b>
            )}
          </>
        );
        const page = entry === current ? 'page' : undefined;
        return links === undefined ? (
          <button key={entry} type="button" aria-current={page} onClick={() => onGo?.(entry)}>
            {content}
          </button>
        ) : (
          <a
            key={entry}
            href={links.hrefs[entry]}
            aria-current={page}
            onClick={(e) => {
              if (!plain(e)) return;
              e.preventDefault();
              if (onGo?.(entry) !== true) links.open(links.hrefs[entry]);
            }}
          >
            {content}
          </a>
        );
      })}
    </nav>
  );
}

/** For the local harness: the addresses are the ones of an invented project, and nothing opens. */
export const SAMPLE_LINKS = linksOf(
  'https://dev.azure.com/contoso',
  'Store',
  'jcbherre',
  () => undefined,
);
