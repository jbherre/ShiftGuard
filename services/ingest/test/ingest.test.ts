import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseReport, type Report } from '@shiftguard/core/report-schema';
import { findingId, productArn, toAsff, toStored, type StoredFinding } from '../src/asff.js';
import {
  chunks,
  IngestError,
  ingestReport,
  type PipelineRecord,
  type Ports,
  type ScanRecord,
} from '../src/ingest.js';
import { decodeS3Key, parseReportKey } from '../src/key.js';

const SAMPLE = readFileSync(
  new URL('../../../ui/public/sample-report.json', import.meta.url),
  'utf8',
);
const base = parseReport(SAMPLE);
const ctx = { accountId: '123456789012', region: 'us-east-1', partition: 'aws' };
const KEY = 'reports/acme/Shop Online/7/42/shiftguard-report.json';
const key = parseReportKey(KEY);
if (key === undefined) throw new Error('test key must parse');

function report(patch: (r: Report) => void = () => undefined): string {
  const r = structuredClone(base);
  patch(r);
  return JSON.stringify(r);
}

/** In-memory ports that record every call. */
function fakePorts(objects: Record<string, string>) {
  const scans: ScanRecord[] = [];
  const pipelines: PipelineRecord[] = [];
  const findings = new Map<string, StoredFinding>();
  const imported: { Id?: string | undefined; RecordState?: string | undefined }[] = [];
  const workflow: { ids: string[]; status: string; note: string | undefined }[] = [];
  const logs: string[] = [];
  let rejectImports = false;
  const ports: Ports = {
    readObject: (_bucket, objectKey, maxBytes) => {
      const body = objects[objectKey] ?? '';
      return Promise.resolve(body.length > maxBytes ? ' '.repeat(maxBytes + 1) : body);
    },
    latestBuildId: (pipeline) => {
      const ids = scans.filter((s) => s.pipeline === pipeline).map((s) => s.buildId);
      return Promise.resolve(ids.length === 0 ? undefined : Math.max(...ids));
    },
    putScan: (scan) => {
      scans.push(scan);
      return Promise.resolve();
    },
    putPipeline: (record) => {
      pipelines.push(record);
      return Promise.resolve();
    },
    listFindings: (pipeline) =>
      Promise.resolve([...findings.values()].filter((f) => f.pipeline === pipeline)),
    putFindings: (list) => {
      for (const f of list) findings.set(f.fingerprint, f);
      return Promise.resolve();
    },
    importFindings: (list) => {
      imported.push(...list);
      return Promise.resolve(
        rejectImports ? [{ id: list[0]?.Id ?? '', code: 'InvalidInput', message: 'bad' }] : [],
      );
    },
    setWorkflow: (ids, status, note) => {
      workflow.push({ ids, status, note });
      return Promise.resolve([]);
    },
    sleep: () => Promise.resolve(),
    log: (message) => {
      logs.push(message);
    },
  };
  return {
    ports,
    scans,
    pipelines,
    findings,
    imported,
    workflow,
    logs,
    reject: (value = true) => {
      rejectImports = value;
    },
  };
}

const at = (iso: string) => () => iso;

describe('report keys', () => {
  it('parses org, project, pipeline and build, with S3 event encoding', () => {
    expect(decodeS3Key('reports/acme/Shop+Online/7/42/shiftguard-report.json')).toBe(KEY);
    expect(key).toEqual({
      organization: 'acme',
      project: 'Shop Online',
      definitionId: 7,
      buildId: 42,
      pipeline: 'acme/Shop Online/7',
    });
  });

  it('rejects anything else', () => {
    for (const bad of [
      'reports/acme/p/7/42/other.json',
      'reports/acme/p/x/42/shiftguard-report.json',
      'reports/acme/p/7/shiftguard-report.json',
      'other/acme/p/7/42/shiftguard-report.json',
      'reports/acme/p\u0001/7/42/shiftguard-report.json',
      `reports/${'a'.repeat(101)}/p/7/42/shiftguard-report.json`,
      'reports/acme/p/99999999999/42/shiftguard-report.json',
    ]) {
      expect(parseReportKey(bad), bad).toBeUndefined();
    }
  });
});

describe('ASFF', () => {
  const finding = base.findings.find(
    (f) => f.cve !== undefined && f.package?.fixedVersion !== undefined,
  );
  if (finding === undefined) throw new Error('sample needs a CVE with a fix');
  const stored = toStored(finding, key, '2026-12-21T00:00:00.000Z', undefined);

  it('maps a vulnerability with its package, fix, severity and provenance', () => {
    const asff = toAsff(stored, ctx, '2026-12-21T01:00:00.000Z');
    expect(asff).toMatchObject({
      SchemaVersion: '2018-10-08',
      Id: `shiftguard/acme/Shop Online/7/${finding.fingerprint}`,
      ProductArn: 'arn:aws:securityhub:us-east-1:123456789012:product/123456789012/default',
      AwsAccountId: '123456789012',
      Types: ['Software and Configuration Checks/Vulnerabilities/CVE'],
      CreatedAt: '2026-12-21T00:00:00.000Z',
      UpdatedAt: '2026-12-21T01:00:00.000Z',
      Severity: { Label: finding.severity.toUpperCase().replace('INFO', 'INFORMATIONAL') },
      RecordState: 'ACTIVE',
      Vulnerabilities: [
        {
          Id: finding.cve,
          VulnerablePackages: [
            {
              Name: finding.package?.name,
              FixedInVersion: finding.package?.fixedVersion,
            },
          ],
        },
      ],
    });
    expect(asff.Remediation?.Recommendation?.Text).toContain(finding.package?.fixedVersion);
    expect(asff.Title?.length).toBeLessThanOrEqual(256);
    expect(asff.Description?.length).toBeLessThanOrEqual(1024);
  });

  it('archives fixed findings and types secrets and IaC checks', () => {
    expect(toAsff({ ...stored, status: 'fixed' }, ctx, 'now').RecordState).toBe('ARCHIVED');
    const secret = { ...stored, tool: 'gitleaks', cve: undefined } as unknown as StoredFinding;
    delete (secret as { cve?: string }).cve;
    expect(toAsff(secret, ctx, 'now').Types).toEqual(['Sensitive Data Identifications/Passwords']);
    const iac = { ...secret, tool: 'checkov' };
    expect(toAsff(iac, ctx, 'now').Types?.[0]).toContain('Industry and Regulatory Standards');
    const code = { ...secret, tool: 'opengrep', cwe: ['CWE-89'], helpUri: 'http://insecure' };
    const asff = toAsff(code, ctx, 'now');
    expect(asff.ProductFields?.['shiftguard/CWE']).toBe('CWE-89');
    expect(asff.Remediation?.Recommendation?.Url).toBeUndefined();
  });

  it('keeps the first sighting and builds ids and product ARNs per partition', () => {
    const again = toStored(finding, key, '2026-12-22T00:00:00.000Z', stored);
    expect(again.firstSeen).toBe('2026-12-21T00:00:00.000Z');
    expect(again.lastSeen).toBe('2026-12-22T00:00:00.000Z');
    expect(productArn({ ...ctx, partition: 'aws-us-gov' })).toMatch(/^arn:aws-us-gov:/);
    expect(findingId('p'.repeat(600), 'f').length).toBe(512);
  });
});

describe('ingestReport', () => {
  it('stores the scan and findings and imports them all', async () => {
    const fake = fakePorts({ [KEY]: report() });
    const result = await ingestReport(
      fake.ports,
      ctx,
      'bucket',
      KEY,
      at('2026-12-21T00:00:00.000Z'),
    );
    expect(result).toMatchObject({
      kind: 'ingested',
      pipeline: 'acme/Shop Online/7',
      buildId: 42,
      fixed: 0,
      imported: base.findings.length,
    });
    expect(fake.scans[0]).toMatchObject({
      buildId: 42,
      gate: base.gate.status,
      blocking: base.gate.blocking,
    });
    expect(fake.findings.size).toBe(base.findings.length);
    // Imports are batched by 100.
    expect(fake.imported).toHaveLength(base.findings.length);
    // Suppressed findings get the Workflow status and the exception as a note.
    const suppressed = base.findings.filter((f) => f.suppression !== undefined).length;
    expect(fake.workflow.flatMap((w) => w.ids)).toHaveLength(suppressed);
    expect(fake.workflow[0]?.status).toBe('SUPPRESSED');
    expect(fake.workflow[0]?.note).toMatch(/approved by/);
    // What the portal needs to know about its exceptions, apart from the text.
    const covered = base.findings.find((f) => f.suppression?.exceptionId !== undefined);
    if (covered === undefined) throw new Error('the sample has an exception with id');
    expect([...fake.findings.values()]).toContainEqual(
      expect.objectContaining({
        fingerprint: covered.fingerprint,
        exceptionId: covered.suppression?.exceptionId,
        severitySource: covered.severitySource,
      }),
    );
  });

  it('archives findings that disappear, and reopens expired exceptions', async () => {
    const [first, second, ...rest] = base.findings;
    if (first === undefined || second === undefined) throw new Error('sample too small');
    const fake = fakePorts({
      [KEY]: report(),
      'reports/acme/Shop Online/7/43/shiftguard-report.json': report((r) => {
        r.findings = rest.map((f) => {
          const copy = { ...f };
          delete copy.suppression;
          return copy;
        });
      }),
    });
    await ingestReport(fake.ports, ctx, 'b', KEY);
    fake.imported.length = 0;
    fake.workflow.length = 0;
    const result = await ingestReport(
      fake.ports,
      ctx,
      'b',
      'reports/acme/Shop Online/7/43/shiftguard-report.json',
    );
    expect(result).toMatchObject({ kind: 'ingested', fixed: 2, suppressed: 0 });
    expect(fake.findings.get(first.fingerprint)?.status).toBe('fixed');
    const archived = fake.imported.filter((f) => f.RecordState === 'ARCHIVED').map((f) => f.Id);
    expect(archived).toEqual([
      findingId(key.pipeline, first.fingerprint),
      findingId(key.pipeline, second.fingerprint),
    ]);
    expect(fake.workflow.some((w) => w.status === 'NEW')).toBe(
      base.findings.slice(2).some((f) => f.suppression !== undefined),
    );
    // A fixed finding is archived once, not on every later run.
    fake.imported.length = 0;
    await ingestReport(
      fake.ports,
      ctx,
      'b',
      'reports/acme/Shop Online/7/43/shiftguard-report.json',
    );
    expect(fake.imported.filter((f) => f.RecordState === 'ARCHIVED')).toHaveLength(0);
  });

  it('skips older builds, pull request reports, invalid reports and foreign keys', async () => {
    const older = 'reports/acme/Shop Online/7/41/shiftguard-report.json';
    const fake = fakePorts({
      [KEY]: report(),
      [older]: report(),
      'reports/acme/p/1/1/shiftguard-report.json': report((r) => {
        r.comparison = {
          baseline: { buildId: 1, branch: 'main', generatedAt: 'x' },
          new: 0,
          newBlocking: 0,
          fixed: 0,
        };
      }),
      'reports/acme/p/1/2/shiftguard-report.json': '{"schemaVersion": 2}',
      'reports/acme/p/1/3/shiftguard-report.json': 'x'.repeat(21 * 1024 * 1024),
    });
    await ingestReport(fake.ports, ctx, 'b', KEY);
    const imported = fake.imported.length;
    expect(await ingestReport(fake.ports, ctx, 'b', older)).toMatchObject({
      kind: 'skipped',
      reason: /older than build 42/,
    });
    expect(fake.imported).toHaveLength(imported);
    expect(fake.scans.map((s) => s.buildId)).toContain(41);
    expect(
      await ingestReport(fake.ports, ctx, 'b', 'reports/acme/p/1/1/shiftguard-report.json'),
    ).toMatchObject({ reason: /pull request/ });
    expect(
      await ingestReport(fake.ports, ctx, 'b', 'reports/acme/p/1/2/shiftguard-report.json'),
    ).toMatchObject({ reason: /invalid report/ });
    expect(
      await ingestReport(fake.ports, ctx, 'b', 'reports/acme/p/1/3/shiftguard-report.json'),
    ).toMatchObject({ reason: /larger than/ });
    expect(await ingestReport(fake.ports, ctx, 'b', 'uploads/x.json')).toMatchObject({
      kind: 'skipped',
    });
  });

  it('fails (so the event is retried) when Security Hub rejects findings', async () => {
    const fake = fakePorts({ [KEY]: report() });
    fake.reject();
    await expect(ingestReport(fake.ports, ctx, 'b', KEY)).rejects.toBeInstanceOf(IngestError);
    expect(fake.logs).toContain('security hub rejected findings');
  });

  it('repeats the transitions when a failed import is retried', async () => {
    const next = 'reports/acme/Shop Online/7/43/shiftguard-report.json';
    const gone = base.findings[0];
    if (gone === undefined) throw new Error('sample too small');
    const fake = fakePorts({
      [KEY]: report(),
      [next]: report((r) => {
        r.findings = r.findings.slice(1);
      }),
    });
    await ingestReport(fake.ports, ctx, 'b', KEY);
    fake.reject();
    await expect(ingestReport(fake.ports, ctx, 'b', next)).rejects.toBeInstanceOf(IngestError);
    expect(fake.findings.get(gone.fingerprint)?.status).not.toBe('fixed');
    fake.reject(false);
    fake.imported.length = 0;
    expect(await ingestReport(fake.ports, ctx, 'b', next)).toMatchObject({ fixed: 1 });
    expect(fake.imported.filter((f) => f.RecordState === 'ARCHIVED')).toHaveLength(1);
  });

  it('waits for imported findings to become updatable, but not forever', async () => {
    const fake = fakePorts({ [KEY]: report() });
    const waits: number[] = [];
    fake.ports.sleep = (ms) => {
      waits.push(ms);
      return Promise.resolve();
    };
    let calls = 0;
    const notFound = (ids: string[]) =>
      ids.map((id) => ({ id, code: 'FindingNotFound', message: 'Finding Not Found' }));
    fake.ports.setWorkflow = (ids) => Promise.resolve((calls += 1) < 3 ? notFound(ids) : []);
    expect(await ingestReport(fake.ports, ctx, 'b', KEY)).toMatchObject({ kind: 'ingested' });
    expect(waits).toEqual([2000, 4000]);

    const stuck = fakePorts({ [KEY]: report() });
    stuck.ports.setWorkflow = (ids) => Promise.resolve(notFound(ids));
    await expect(ingestReport(stuck.ports, ctx, 'b', KEY)).rejects.toBeInstanceOf(IngestError);
    expect(stuck.findings.size).toBe(0);
  });

  it('dates fixes and reopenings, and keeps the latest state per pipeline', async () => {
    const [first] = base.findings;
    if (first === undefined) throw new Error('sample has findings');
    const source = { repository: 'shop', branch: 'refs/heads/main' };
    const fake = fakePorts({ [KEY]: report((r) => (r.source = source)) });
    await ingestReport(fake.ports, ctx, 'b', KEY, at('2026-12-01T00:00:00.000Z'));
    expect(fake.pipelines[0]).toMatchObject({
      pipeline: 'acme/Shop Online/7',
      source,
      active: base.findings.filter((f) => f.suppression === undefined).length,
      suppressed: base.findings.filter((f) => f.suppression !== undefined).length,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const without = fakePorts({ [KEY]: report((r) => r.findings.shift()) });
    without.ports.listFindings = fake.ports.listFindings;
    without.ports.putFindings = fake.ports.putFindings;
    await ingestReport(without.ports, ctx, 'b', KEY, at('2026-12-05T00:00:00.000Z'));
    expect(fake.findings.get(first.fingerprint)).toMatchObject({
      status: 'fixed',
      fixedAt: '2026-12-05T00:00:00.000Z',
    });

    for (const day of ['09', '10']) {
      await ingestReport(fake.ports, ctx, 'b', KEY, at(`2026-12-${day}T00:00:00.000Z`));
      const back = fake.findings.get(first.fingerprint);
      expect(back).toMatchObject({ firstSeen: '2026-12-01T00:00:00.000Z' });
      expect(back?.reopenedAt).toBe('2026-12-09T00:00:00.000Z');
      expect(back?.fixedAt).toBeUndefined();
    }
  });

  it('lets storage errors through for a retry', async () => {
    const fake = fakePorts({ [KEY]: report() });
    fake.ports.readObject = () => Promise.reject(new Error('AccessDenied'));
    await expect(ingestReport(fake.ports, ctx, 'b', KEY)).rejects.toThrow('AccessDenied');
  });

  it('chunks arrays', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 100)).toEqual([]);
  });
});
