import { describe, expect, it } from 'vitest';
import { normalizeArtifactPath } from '../src/index.js';

const bases = { ROOT: { uri: 'file:///workspace/repo/' } };

describe('normalizeArtifactPath', () => {
  it.each([
    ['src/app.ts', 'src/app.ts'],
    ['./src//app.ts', 'src/app.ts'],
    ['src\\win\\file.ts', 'src/win/file.ts'],
    ['my%20dir/a.tf', 'my dir/a.tf'],
    ['file:///workspace/repo/infra/main.tf', 'infra/main.tf'],
  ])('normalizes %s', (uri, expected) => {
    expect(normalizeArtifactPath(uri, 'ROOT', bases)).toBe(expected);
  });

  it.each([
    [undefined],
    [''],
    ['../secret'],
    ['a/../../b'],
    ['/etc/passwd'],
    ['C:/Windows/system.ini'],
    ['.%5cC:%2Fx'],
    ['file:///other/place/x.tf'],
    ['https://evil.example/x'],
    ['%E0%A4%A'],
    ['a/b%00c'],
    ['.'],
    ['x'.repeat(2000)],
  ])('rejects %s', (uri) => {
    expect(normalizeArtifactPath(uri, 'ROOT', bases)).toBeUndefined();
  });

  it('strips a base even without uriBaseId', () => {
    expect(normalizeArtifactPath('file:///workspace/repo/a.txt', undefined, bases)).toBe('a.txt');
    expect(
      normalizeArtifactPath('file:///workspace/repo/a.txt', undefined, {
        R: { uri: 'file:///workspace/repo' },
      }),
    ).toBe('a.txt');
  });
});
