// The published exceptions in S3.
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3ServiceException,
  type S3Client,
} from '@aws-sdk/client-s3';
import type { Ports } from './publish.js';

const failedWith = (error: unknown, ...codes: number[]) =>
  error instanceof S3ServiceException && codes.includes(error.$metadata.httpStatusCode ?? 0);

export const portsOf = (s3: S3Client, bucket: string): Ports => ({
  async current(key) {
    try {
      const { ETag: etag, Metadata } = await s3.send(
        new HeadObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (etag === undefined) throw new Error('S3 did not say which object is there');
      const version = Number(Metadata?.['version']);
      // Not written by this function: whatever it is, it gives way.
      return { etag, version: Number.isSafeInteger(version) ? version : 0 };
    } catch (error) {
      if (failedWith(error, 404)) return undefined;
      throw error;
    }
  },
  async write({ key, version, body }, replaces) {
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: 'application/json',
          Metadata: { version: String(version) },
          ...(replaces === undefined ? { IfNoneMatch: '*' } : { IfMatch: replaces.etag }),
        }),
      );
      return true;
    } catch (error) {
      // 412: another object is there. 409: someone was writing at the same time. 404: it is gone.
      if (failedWith(error, 404, 409, 412)) return false;
      throw error;
    }
  },
  log(level, message, fields) {
    // Structured logs; never the content of the records.
    console[level](JSON.stringify({ message, ...fields }));
  },
});
