// What both views need to live inside Azure DevOps: the SDK, its theme, the language and React.
import * as SDK from 'azure-devops-extension-sdk';
import type { ReactElement, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { startI18n } from '@shiftguard/design';
import { FullScreen, type Layout } from './fullscreen.js';
import { loadSection, type SectionLinks } from './section.js';
import { isDarkColor } from './view.js';

function followTheme(): void {
  const apply = () => {
    const color = getComputedStyle(document.documentElement).getPropertyValue('--background-color');
    document.documentElement.dataset['theme'] = isDarkColor(color) ? 'dark' : 'light';
  };
  apply();
  // The SDK says when the person changes the theme of Azure DevOps.
  window.addEventListener('themeApplied', apply);
}

/** A view that has the whole page for itself: it opens in full screen. */
export async function startHub(
  view: (links: SectionLinks | undefined) => ReactElement,
): Promise<void> {
  let layout: Layout | undefined;
  let links: SectionLinks | undefined;
  await startView(
    () => <FullScreen layout={layout}>{view(links)}</FullScreen>,
    async () => {
      // Without these services, the view works the same in the normal page.
      [layout, links] = await Promise.all([
        SDK.getService<Layout>('ms.vss-features.host-page-layout-service').catch(() => undefined),
        loadSection(SDK.getWebContext().project.name).catch(() => undefined),
      ]);
    },
  );
}

export async function startView(
  view: () => ReactNode,
  prepare?: () => Promise<void>,
): Promise<void> {
  try {
    await SDK.init({ loaded: false, applyTheme: true });
    followTheme();
    await Promise.all([startI18n(), prepare?.()]);
    const root = document.getElementById('root');
    if (root === null) throw new Error('The page has no #root');
    createRoot(root).render(view());
  } catch (error) {
    await SDK.notifyLoadFailed(asError(error)).catch(() => undefined);
  }
}

export const loaded = (): void => {
  SDK.notifyLoadSucceeded().catch(() => undefined);
};
export const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));
