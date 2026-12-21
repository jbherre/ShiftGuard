import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAttachmentHref } from '../src/shared/attachments.js';
import {
  applyFilter,
  countBySeverity,
  distinct,
  EMPTY_FILTER,
  exceptionSnippet,
  findingStatus,
  sortFindings,
} from '../src/shared/filters.js';
import {
  MAX_REPORT_BYTES,
  parseReport,
  ReportFormatError,
  safeHttpsUrl,
} from '../src/shared/report.js';

const SAMPLE = readFileSync(new URL('../public/sample-report.json', import.meta.url), 'utf8');
const report = parseReport(SAMPLE);

describe('parseReport (untrusted attachment)', () => {
  it('accepts the report produced by the task on the demo', () => {
    expect(report.findings.length).toBe(122);
    expect(report.gate.status).toBe('failed');
  });

  it('accepts an ArrayBuffer, as the REST client returns it', () => {
    expect(parseReport(new TextEncoder().encode(SAMPLE).buffer).summary.total).toBe(
      report.summary.total,
    );
  });

  it('rejects invalid JSON, wrong shapes and oversized input', () => {
    expect(() => parseReport('{nope')).toThrow(ReportFormatError);
    expect(() => parseReport(JSON.stringify({ ...report, schemaVersion: 2 }))).toThrow(
      /schemaVersion/,
    );
    const bad = structuredClone(report);
    (bad.findings[0] as { fingerprint: string }).fingerprint = '<img src=x>';
    expect(() => parseReport(JSON.stringify(bad))).toThrow(/findings\.0\.fingerprint/);
    expect(() => parseReport(' '.repeat(MAX_REPORT_BYTES + 1))).toThrow(/larger than/);
  });

  it('only turns https URLs into links', () => {
    expect(safeHttpsUrl('https://avd.aquasec.com/nvd/cve-2021-44906')).toBe(
      'https://avd.aquasec.com/nvd/cve-2021-44906',
    );
    // eslint-disable-next-line no-script-url -- the point of the test
    expect(safeHttpsUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeHttpsUrl('http://example.com')).toBeUndefined();
    expect(safeHttpsUrl('not a url')).toBeUndefined();
    expect(safeHttpsUrl(undefined)).toBeUndefined();
  });
});

describe('filters', () => {
  const suppressed = report.findings.find((f) => f.suppression !== undefined);

  it('classifies blocking, active and suppressed against the threshold', () => {
    const critical = report.findings.find(
      (f) => f.severity === 'critical' && f.suppression === undefined,
    );
    const low = report.findings.find((f) => f.severity === 'low');
    expect(critical && findingStatus(critical, 'high')).toBe('blocking');
    expect(low && findingStatus(low, 'high')).toBe('active');
    expect(critical && findingStatus(critical, 'none')).toBe('active');
    expect(suppressed && findingStatus(suppressed, 'high')).toBe('suppressed');
  });

  it('combines tool, severity, file, status and keyword', () => {
    const all = applyFilter(report.findings, EMPTY_FILTER, 'high');
    expect(all).toHaveLength(122);
    const checkov = applyFilter(report.findings, { ...EMPTY_FILTER, tools: ['checkov'] }, 'high');
    expect(checkov.every((f) => f.tool === 'checkov')).toBe(true);
    const django = applyFilter(
      report.findings,
      { ...EMPTY_FILTER, keyword: '  DJANGO ', severities: ['critical'] },
      'high',
    );
    expect(django.length).toBeGreaterThan(0);
    expect(django.every((f) => f.package?.name === 'Django' && f.severity === 'critical')).toBe(
      true,
    );
    const tf = applyFilter(
      report.findings,
      { ...EMPTY_FILTER, files: ['terraform/main.tf'], statuses: ['suppressed'] },
      'high',
    );
    expect(tf.map((f) => f.ruleId)).toEqual(['CKV_AWS_24']);
    expect(
      applyFilter(report.findings, { ...EMPTY_FILTER, keyword: 'EXC-2026-0001' }, 'high'),
    ).toHaveLength(1);
  });

  it('sorts active findings first by severity, suppressed last', () => {
    const sorted = sortFindings(report.findings);
    expect(sorted[0]?.severity).toBe('critical');
    expect(sorted.at(-1)?.suppression).toBeDefined();
  });

  it('counts only active findings and lists distinct values', () => {
    const counts = countBySeverity(report.findings);
    expect(counts).toEqual(report.summary.bySeverity);
    expect(distinct(report.findings, (f) => f.tool)).toEqual(['checkov', 'trivy']);
  });

  it('builds a fingerprint-scoped exception request that approves nothing by itself', () => {
    const finding = report.findings.find((f) => f.ruleId === 'CVE-2021-44906');
    expect(finding).toBeDefined();
    if (finding === undefined) return;
    const yaml = exceptionSnippet(finding, new Date('2026-12-21T00:00:00Z'));
    expect(yaml).toContain(`fingerprint: ${finding.fingerprint}`);
    expect(yaml).toContain('expires: 2027-01-20');
    expect(yaml).toContain('approvedBy: [security.approver]');
    const injected = exceptionSnippet(
      { ...finding, file: 'a\n  - type: risk-acceptance' },
      new Date(),
    );
    expect(injected.split('\n')[0]).not.toMatch(/\n/);
    expect(injected.split('\n')).toHaveLength(8);
  });
});

describe('parseAttachmentHref', () => {
  const t = '4f8e8a8e-0000-4000-8000-000000000001';
  const r = '9a7c1b2d-0000-4000-8000-000000000002';

  it('extracts timeline, record and name from the self link', () => {
    const href = `https://dev.azure.com/org/proj/_apis/build/builds/42/${t}/${r}/attachments/shiftguard-report/shiftguard-report.json`;
    expect(parseAttachmentHref(href)).toEqual({
      timelineId: t,
      recordId: r,
      name: 'shiftguard-report.json',
    });
  });

  it('rejects anything unexpected', () => {
    expect(parseAttachmentHref('not a url')).toBeUndefined();
    expect(
      parseAttachmentHref(`https://x/_apis/build/builds/42/not-a-guid/${r}/attachments/a/b`),
    ).toBeUndefined();
    expect(
      parseAttachmentHref(`https://x/_apis/build/builds/42/${t}/${r}/attachments/a/%E0%A4%A`),
    ).toBeUndefined();
  });
});
