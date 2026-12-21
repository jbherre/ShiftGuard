// @vitest-environment jsdom
import i18next from 'i18next';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { daysUntil, formats } from '../src/format.js';
import { preferredLanguage, readSetting, saveSetting, setLanguage, startI18n } from '../src/i18n.js';
import { en } from '../src/messages/en.js';
import { es } from '../src/messages/es.js';

const leaves = (o: object, path = ''): [string, string][] =>
  Object.entries(o).flatMap(([k, v]: [string, unknown]) =>
    typeof v === 'string' ? [[path + k, v]] : leaves(v as object, `${path}${k}.`),
  );
const variables = (text: string) => [...text.matchAll(/\{\{(\w+)/g)].map((m) => m[1]).sort();

describe('messages', () => {
  it('have the same keys and variables in both languages', () => {
    const spanish = new Map(leaves(es));
    for (const [key, text] of leaves(en)) {
      expect(variables(spanish.get(key) ?? ''), key).toEqual(variables(text));
    }
    expect(spanish.size).toBe(leaves(en).length);
  });
});

describe('language', () => {
  beforeAll(() => startI18n('en'));

  it('prefers what was chosen, then the browser, then English', () => {
    expect(preferredLanguage('es', ['en-US'])).toBe('es');
    expect(preferredLanguage(null, ['fr-FR', 'es-CO', 'en'])).toBe('es');
    expect(preferredLanguage('xx', ['fr'])).toBe('en');
  });

  it('changes the page language and remembers it', async () => {
    await setLanguage('es');
    expect(document.documentElement.lang).toBe('es');
    expect(readSetting('sg-lang')).toBe('es');
    expect(i18next.t('unit.finding', { count: 1 })).toBe('1 hallazgo');
    expect(i18next.t('unit.finding', { count: 1234567 })).toBe('1.234.567 hallazgos');
  });

  it('works when the browser blocks storage', () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    expect(readSetting('x')).toBeNull();
    expect(() => {
      saveSetting('x', '1');
    }).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe('formats', () => {
  const now = new Date(2026, 11, 21, 12);
  const f = formats('en', 'minutes ago');

  it('writes dates and lists, and leaves an invalid date as it came', () => {
    expect(f.date('2026-12-21')).toBe('Dec 21, 2026');
    expect(f.date('soon')).toBe('soon');
    expect(f.list(['a', 'b', 'c'])).toBe('a, b, and c');
  });

  it('says how long ago', () => {
    const before = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
    expect(f.ago(before(0.2), now)).toBe('minutes ago');
    expect(f.ago(before(3), now)).toBe('3 hours ago');
    expect(f.ago(before(50), now)).toBe('2 days ago');
    expect(f.ago('never', now)).toBe('never');
  });

  it('counts whole days until a date', () => {
    expect(daysUntil('2026-12-21', now)).toBe(0);
    expect(daysUntil('2026-12-24', now)).toBe(3);
    expect(daysUntil('2026-12-19', now)).toBe(-2);
  });
});
