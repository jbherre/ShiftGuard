// One event of the audit table -> what the pipelines of that repository may read about it.
import { createHash } from 'node:crypto';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { publishedSchema, toPublished } from '@shiftguard/core/governance';
import type { RequestEvent } from '@shiftguard/core/requests';
import type { DynamoDBRecord } from 'aws-lambda';

export interface Publication {
  key: string;
  /** The version of the request that left it so: an older event never replaces a newer one. */
  version: number;
  body: string;
}

/** Percent-encodes everything but A-Z a-z 0-9 - _ . ~, like Terraform and jq's @uri. */
export function segment(name: string): string {
  // "." and ".." mean something to whoever copies the objects to a folder.
  if (/^\.+$/.test(name)) return name.replaceAll('.', '%2E');
  return encodeURIComponent(name).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Undefined when the repository has no name: no pipeline could ask for it. */
export function repositoryPrefix(repository: string): string | undefined {
  if (repository.startsWith('?')) return undefined;
  // Only the first two can be split: other providers have "/" in the name of a repository.
  const [first, second, ...rest] = repository.split('/');
  const name = rest.join('/');
  if (!first || !second || name === '') return undefined;
  return `registry/${segment(first)}/${segment(second)}/${segment(name)}/`;
}

/** The same person is the same value, and it says nothing about who it is. */
const opaque = (subject: string): string =>
  createHash('sha256').update(`shiftguard ${subject}`).digest('hex').slice(0, 32);

type Image = NonNullable<DynamoDBRecord['dynamodb']>['NewImage'];

export function eventOf(image: Image): RequestEvent {
  if (image === undefined) throw new Error('The event has no content');
  // Same wire format; only the type names differ.
  return unmarshall(image as Record<string, AttributeValue>) as RequestEvent;
}

/** Undefined when the event changes nothing for a pipeline. */
export function publicationOf({ request, to }: RequestEvent): Publication | undefined {
  // Nothing else follows an approval: before it, there is nothing published.
  if (to !== 'approved' && to !== 'revoked') return undefined;
  const { id, version, target } = request;
  const prefix = repositoryPrefix(target.repository);
  if (prefix === undefined) return undefined;
  const content =
    to === 'approved'
      ? publishedSchema.parse(toPublished(request, opaque))
      : // Not deleted: with nothing there, a late approval could bring it back.
        { schemaVersion: 1, id, revoked: true };
  return { key: `${prefix}${segment(id)}.json`, version, body: JSON.stringify(content) };
}
