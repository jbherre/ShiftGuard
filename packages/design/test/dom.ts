// jsdom has no layout and, depending on the version, no modal dialogs: the least to test views.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll } from 'vitest';
import { startI18n } from '../src/i18n.js';

export function setupDom(): void {
  beforeAll(async () => {
    const dialog = HTMLDialogElement.prototype;
    dialog.showModal = function showModal() {
      this.open = true;
    };
    dialog.close = function close() {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    // As someone with reduced motion: nothing animates, everything must still work.
    window.matchMedia = (query) => ({ matches: query.includes('reduce') }) as MediaQueryList;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { value: 900 });
    await startI18n('en');
  });
  afterEach(cleanup);
}
