// The hubs open in full screen, without the header and the menus of Azure DevOps. Whoever leaves it
// finds the normal page the next time: the choice is kept in the browser.
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { FullScreenContext, readSetting, saveSetting } from '@shiftguard/design';

/** The part of the page layout service of Azure DevOps that is used here. */
export interface Layout {
  getFullScreenMode: () => Promise<boolean>;
  setFullScreenMode: (on: boolean) => unknown;
}

const KEY = 'shiftguard.fullscreen';

export function FullScreen(props: {
  layout: Layout | undefined;
  children: ReactNode;
}): ReactElement {
  const { layout, children } = props;
  const [on, setOn] = useState(false);
  const change = useCallback(
    async (next: boolean) => {
      await layout?.setFullScreenMode(next);
      setOn(next);
    },
    [layout],
  );
  useEffect(() => {
    if (layout === undefined) return;
    if (readSetting(KEY) !== 'off')
      void Promise.resolve(true)
        .then(change)
        .catch(() => undefined);
    // Azure DevOps can change it too: the page then has another size.
    const sync = () => {
      layout.getFullScreenMode().then(setOn, () => undefined);
    };
    // Going back in the browser must not leave the next page without its menus.
    const leave = () => {
      void layout.setFullScreenMode(false);
    };
    window.addEventListener('resize', sync);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('pagehide', leave);
    };
  }, [layout, change]);
  const value = useMemo(
    () =>
      layout && {
        on,
        toggle: () => {
          change(!on).then(
            () => {
              saveSetting(KEY, on ? 'off' : 'on');
            },
            () => undefined,
          );
        },
      },
    [layout, on, change],
  );
  return <FullScreenContext value={value}>{children}</FullScreenContext>;
}

/** For the local harness: it has no page around it to hide. */
export function sampleLayout(): Layout {
  let now = false;
  return {
    getFullScreenMode: () => Promise.resolve(now),
    setFullScreenMode: (on) => {
      now = on;
    },
  };
}
