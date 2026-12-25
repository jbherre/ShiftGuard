// Lambda entry point: audit table stream -> archiveChanges with the real S3 client.
import { PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';
import { archiveChanges, type Ports } from './archive.js';

const s3 = new S3Client({});

const AUDIT_BUCKET = process.env['AUDIT_BUCKET'];
if (!AUDIT_BUCKET) throw new Error('Missing environment variable AUDIT_BUCKET');

const ports: Ports = {
  async createObject(key, body) {
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: AUDIT_BUCKET,
          Key: key,
          Body: body,
          ContentType: 'application/json',
          // S3 requires a checksum when the bucket has Object Lock.
          ChecksumAlgorithm: 'SHA256',
          IfNoneMatch: '*',
        }),
      );
      return 'created';
    } catch (error) {
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412) {
        return 'exists';
      }
      throw error;
    }
  },
  log(level, message, fields) {
    // Structured logs; never the content of the records.
    console[level](JSON.stringify({ message, ...fields }));
  },
};

export function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  return archiveChanges(ports, event.Records);
}
