import { describe, expect, it } from 'vitest';
import { reportSource } from '../src/report/source.js';

const from = (vars: Record<string, string>) => reportSource((name) => vars[name]);

describe('reportSource', () => {
  it('reads names, branch and commit', () => {
    expect(
      from({
        'Build.Repository.Name': 'shop',
        'Build.Repository.Provider': 'TfsGit',
        'Build.SourceBranch': 'refs/heads/main',
        'Build.SourceVersion': 'A'.repeat(40),
        'Build.DefinitionName': 'shop-ci',
        'Build.Repository.Uri': 'https://user:secret@example.test/shop',
      }),
    ).toEqual({
      repository: 'shop',
      provider: 'azure-repos',
      branch: 'refs/heads/main',
      commit: 'a'.repeat(40),
      pipeline: 'shop-ci',
    });
  });

  it('leaves out what is missing or malformed and cuts long names', () => {
    expect(from({ 'Build.SourceVersion': 'abc', 'Build.SourceBranch': ' ' })).toEqual({});
    expect(from({ 'Build.Repository.Provider': 'Svn' })).toEqual({});
    expect(from({ 'Build.DefinitionName': 'x'.repeat(400) }).pipeline).toHaveLength(260);
  });
});
