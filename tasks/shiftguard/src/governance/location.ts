import type { RegistryLocation } from './azure-devops.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function httpsUrl(value: string | undefined): URL | undefined {
  if (value === undefined || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === 'https:' ? url : undefined;
}

/** https://dev.azure.com/org/ or the older https://org.visualstudio.com/ */
export function organizationOf(collectionUri: string | undefined): string | undefined {
  const url = httpsUrl(collectionUri);
  if (url === undefined) return undefined;
  const old = /^([\w-]+)\.visualstudio\.com$/i.exec(url.hostname)?.[1];
  const name = old ?? decodeURIComponent(url.pathname.split('/')[1] ?? '');
  return name === '' ? undefined : name;
}

/** The project of the pipeline, from predefined variables. */
export function registryLocation(variable: (name: string) => string | undefined): RegistryLocation {
  const url = httpsUrl(variable('System.CollectionUri'));
  const projectId = variable('System.TeamProjectId') ?? '';
  if (url === undefined || !GUID.test(projectId)) {
    throw new Error('pipeline variables are missing or malformed');
  }
  return { collectionUri: url.href.endsWith('/') ? url.href : `${url.href}/`, projectId };
}

/** Without the user, ".git" or capital letters, which change nothing about which one it is. */
function sameAddress(value: string): string | undefined {
  const url = httpsUrl(value);
  if (url === undefined) return undefined;
  const path = decodeURIComponent(url.pathname)
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  return `${url.host}${path}`.toLowerCase();
}

/** Whether a .git/config comes from that address. The variables name another one when the pipeline
 * was started by a repository it only uses. */
export function isCloneOf(gitConfig: string | undefined, uri: string | undefined): boolean {
  const origin = /^\s*\[remote "origin"\]([^[]*)/m.exec(gitConfig ?? '')?.[1] ?? '';
  const url = /^\s*url\s*=\s*(\S+)\s*$/m.exec(origin)?.[1];
  const from = url === undefined ? undefined : sameAddress(url);
  return from !== undefined && uri !== undefined && from === sameAddress(uri);
}
