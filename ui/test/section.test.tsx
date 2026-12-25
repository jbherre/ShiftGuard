// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { setupDom } from '../../packages/design/test/dom.js';
import {
  ENTRIES,
  SectionLink,
  SectionMenu,
  entryOf,
  linksOf,
  noteGovernance,
  sawGovernance,
} from '../src/shared/section.js';

setupDom();

interface Manifest {
  id: string;
  publisher: string;
  contributions: { id: string; type: string; targets: string[] }[];
}
const manifest = (path: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../..', path), 'utf8')) as Manifest;
const manifests = [manifest('vss-extension.json'), manifest('governance/vss-extension.json')];

const open = vi.fn();
const links = linksOf('https://dev.azure.com/contoso/', 'My Store', 'jcbherre', open);

describe('the ShiftGuard section', () => {
  it('has the address of each hub that the two extensions declare, in one group', () => {
    const hubs = manifests.flatMap((m) =>
      m.contributions
        .filter((c) => c.type === 'ms.vss-web.hub')
        .map((c) => {
          const full = `${m.publisher}.${m.id}`;
          const [target = ''] = c.targets;
          return { id: `${full}.${c.id}`, group: target.startsWith('.') ? full + target : target };
        }),
    );
    expect(hubs.map((h) => entryOf(h.id))).toEqual(ENTRIES);
    expect(Object.values(links.hrefs)).toEqual(
      hubs.map((h) => `https://dev.azure.com/contoso/My%20Store/_apps/hub/${h.id}`),
    );
    expect(new Set(hubs.map((h) => h.group))).toEqual(
      new Set(['jcbherre.shiftguard.shiftguard-section']),
    );
    expect(entryOf('someone.else.hub')).toBeUndefined();
  });

  it('opens another page, or another tab of the browser with a modifier', () => {
    render(<SectionMenu links={links} current="overview" />);
    expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Overview');
    const audit = screen.getByRole('link', { name: 'Audit' });
    fireEvent.click(audit);
    expect(open).toHaveBeenCalledExactlyOnceWith(links.hrefs.audit);
    const other = createEvent.click(audit, { ctrlKey: true });
    fireEvent(audit, other);
    expect(other.defaultPrevented).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is also a single link, for the tab of a build', () => {
    open.mockClear();
    render(
      <SectionLink links={links} entry="overview">
        See the whole project
      </SectionLink>,
    );
    const link = screen.getByRole('link');
    fireEvent.click(link, { metaKey: true });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledWith(links.hrefs.overview);
  });

  it('remembers that Governance is used in an organization', () => {
    expect(sawGovernance('contoso')).toBe(false);
    noteGovernance('contoso');
    expect(sawGovernance('contoso')).toBe(true);
    expect(sawGovernance('fabrikam')).toBe(false);
  });
});
