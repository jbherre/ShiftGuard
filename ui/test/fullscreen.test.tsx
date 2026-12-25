// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HostFrame } from '@shiftguard/design';
import { setupDom } from '../../packages/design/test/dom.js';
import { FullScreen, sampleLayout, type Layout } from '../src/shared/fullscreen.js';

setupDom();
beforeEach(() => {
  localStorage.clear();
});

const show = (layout: Layout | undefined) =>
  render(
    <FullScreen layout={layout}>
      <HostFrame>content</HostFrame>
    </FullScreen>,
  );
const exit = () => screen.findByRole('button', { name: 'Exit full screen' });
const enter = () => screen.findByRole('button', { name: 'Full screen' });

describe('full screen', () => {
  it('is how a hub opens, and leaving it is remembered', async () => {
    const layout = sampleLayout();
    const first = show(layout);
    await userEvent.click(await exit());
    await enter();
    expect(await layout.getFullScreenMode()).toBe(false);
    first.unmount();

    const again = sampleLayout();
    const set = vi.spyOn(again, 'setFullScreenMode');
    show(again);
    await enter();
    expect(set).not.toHaveBeenCalled();
    await userEvent.click(await enter());
    await exit();
    expect(localStorage.getItem('shiftguard.fullscreen')).toBe('on');
  });

  it('follows a change made by Azure DevOps, and gives the menus back when leaving', async () => {
    const layout = sampleLayout();
    show(layout);
    await exit();
    layout.setFullScreenMode(false);
    window.dispatchEvent(new Event('resize'));
    await enter();
    layout.setFullScreenMode(true);
    window.dispatchEvent(new Event('pagehide'));
    expect(await layout.getFullScreenMode()).toBe(false);
  });

  it('has no button where it cannot work, and a refusal leaves the normal page', async () => {
    const without = show(undefined);
    expect(screen.queryByRole('button', { name: /full screen/i })).toBeNull();
    without.unmount();
    const refuse = vi.fn(() => Promise.reject(new Error('No')));
    show({ getFullScreenMode: refuse, setFullScreenMode: refuse });
    await userEvent.click(await enter());
    window.dispatchEvent(new Event('resize'));
    await waitFor(() => {
      expect(refuse).toHaveBeenCalledTimes(3);
    });
    await enter();
  });

  it('can be read in the other language, which is remembered', async () => {
    show(sampleLayout());
    await userEvent.click(screen.getByRole('button', { name: /ver en español/ }));
    await screen.findByRole('button', { name: 'Salir de pantalla completa' });
    expect(localStorage.getItem('sg-lang')).toBe('es');
    await userEvent.click(screen.getByRole('button', { name: /view in English/ }));
    await exit();
  });
});
