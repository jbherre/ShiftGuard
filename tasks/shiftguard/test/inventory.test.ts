import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOLS } from '@shiftguard/core';
import { detectApplicableTools } from '../src/detect/inventory.js';

async function repo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sg-inv-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

describe('detectApplicableTools (auto mode)', () => {
  it('runs only the secret scanner on a repository with nothing else', async () => {
    const root = await repo({ 'README.md': '# hi', 'src/main.c': 'int main(){}' });
    const result = await detectApplicableTools(root, TOOLS, []);
    expect(result).toMatchObject({ complete: true, selected: ['gitleaks'] });
    expect(result.skipped.map((s) => s.tool)).toEqual(['trivy', 'checkov', 'opengrep']);
  });

  it('finds lock files and IaC by name, in any folder', async () => {
    const root = await repo({ 'web/package-lock.json': '{}', 'infra/main.TF': '' });
    const result = await detectApplicableTools(root, TOOLS, []);
    expect(result.selected).toEqual(['trivy', 'checkov', 'gitleaks']);
    expect(result.skipped.map((s) => s.tool)).toEqual(['opengrep']);
    expect(result.evidence).toMatchObject({
      trivy: 'web/package-lock.json',
      checkov: 'infra/main.TF',
    });
  });

  it.each([
    ['k8s/deploy.yaml', 'apiVersion: apps/v1\nkind: Deployment\n'],
    ['cfn/stack.json', '{"AWSTemplateFormatVersion": "2010-09-09"}'],
    [
      'arm/azuredeploy.json',
      '{"$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#"}',
    ],
  ])('recognizes %s by its content', async (path, content) => {
    const root = await repo({ [path]: content, 'config/app.yaml': 'name: x\n' });
    expect((await detectApplicableTools(root, ['checkov'], [])).evidence.checkov).toBe(path);
  });

  it.each([
    ['src/api/handler.ts', 'export const x = 1;'],
    ['svc/main.go', 'package main'],
    ['ci/release.yml', 'steps:\n  - script: make\n'],
    ['ci/token.yaml', 'value: $(System.AccessToken)\n'],
  ])('runs code analysis for %s', async (path, content) => {
    const root = await repo({ [path]: content });
    expect((await detectApplicableTools(root, ['opengrep'], [])).evidence.opengrep).toBe(path);
  });

  it('does not take any YAML file for a pipeline', async () => {
    const root = await repo({ 'config/app.yml': 'name: shop\nreplicas: 2\n' });
    expect((await detectApplicableTools(root, ['opengrep'], [])).selected).toEqual([]);
  });

  it('ignores excluded paths, vendored folders and symlinks', async () => {
    const root = await repo({
      'demo/main.tf': '',
      'node_modules/x/package-lock.json': '{}',
      'outside/requirements.txt': 'flask==1.0',
    });
    await mkdir(join(root, 'app'));
    await symlink(join(root, 'outside/requirements.txt'), join(root, 'app/requirements.txt'));
    const result = await detectApplicableTools(
      root,
      ['trivy', 'checkov'],
      ['demo/**', 'outside/**'],
    );
    expect(result.selected).toEqual([]);
  });

  it('runs every tool when the tree is too large or unreadable (fail-safe)', async () => {
    const root = await repo({ 'a.txt': '', 'b.txt': '', 'c.txt': '' });
    const big = await detectApplicableTools(root, TOOLS, [], 2);
    expect(big).toMatchObject({ complete: false, selected: [...TOOLS], skipped: [] });
    expect(big.warning).toMatch(/more than 2 entries/);

    const missing = await detectApplicableTools(join(root, 'nope'), TOOLS, []);
    expect(missing).toMatchObject({ complete: false, selected: [...TOOLS] });
    expect(missing.warning).toMatch(/Could not list/);
  });
});
