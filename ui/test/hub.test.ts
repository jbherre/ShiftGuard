import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  freshness,
  groupByPipeline,
  simulate,
  topCwes,
  trend,
  type PipelineRun,
} from '../src/shared/hub.js';
import { parseReport, type Report } from '../src/shared/report.js';

const base = parseReport(
  readFileSync(new URL('../public/sample-report.json', import.meta.url), 'utf8'),
);

function withReport(patch: (r: Report) => void): Report {
  const r = structuredClone(base);
  patch(r);
  return r;
}

function run(
  definitionId: number,
  buildId: number,
  finishTime: string,
  report: Report = base,
): PipelineRun {
  return {
    definitionId,
    definitionName: `pipeline-${String(definitionId)}`,
    buildId,
    buildNumber: String(buildId),
    branch: 'main',
    finishTime,
    report,
  };
}

const clean = withReport((r) => {
  r.findings = [];
  r.gate = { ...r.gate, status: 'passed', blocking: 0 };
  r.summary.bySeverity = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
});

describe('groupByPipeline', () => {
  it('groups runs newest first and lists the most blocking pipelines first', () => {
    const groups = groupByPipeline([
      run(2, 20, '2026-12-01T10:00:00.000Z', clean),
      run(1, 11, '2026-12-02T10:00:00.000Z'),
      run(1, 10, '2026-12-01T10:00:00.000Z', clean),
    ]);
    expect(groups.map((g) => g.definitionId)).toEqual([1, 2]);
    expect(groups[0]?.latest.buildId).toBe(11);
    expect(groups[0]?.runs.map((r) => r.buildId)).toEqual([11, 10]);
  });
});

describe('trend', () => {
  it('carries each pipeline forward on days it did not run', () => {
    const points = trend(
      groupByPipeline([
        run(1, 10, '2026-12-01T10:00:00.000Z'),
        run(2, 20, '2026-12-02T10:00:00.000Z', clean),
        run(1, 11, '2026-12-03T10:00:00.000Z', clean),
      ]),
    );
    expect(points.map((p) => p.day)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(points[0]?.counts.critical).toBe(base.summary.bySeverity.critical);
    expect(points[1]?.blocking).toBe(base.gate.blocking);
    expect(points[2]?.blocking).toBe(0);
  });
});

describe('simulate', () => {
  const groups = groupByPipeline([run(1, 10, '2026-12-01T10:00:00.000Z')]);

  it('reproduces the current gate with the same policy', () => {
    const [row] = simulate(groups, 'high', 'all');
    expect(row?.simulated).toEqual(row?.current);
  });

  it('never fails with "none" unless a tool failed, and fails more with a lower threshold', () => {
    expect(simulate(groups, 'none', 'all')[0]?.simulated.blocking).toBe(0);
    const high = simulate(groups, 'high', 'all')[0]?.simulated.blocking ?? 0;
    const medium = simulate(groups, 'medium', 'all')[0]?.simulated.blocking ?? 0;
    expect(medium).toBeGreaterThan(high);
  });

  it('with scope "new" ignores findings already on the target branch', () => {
    const compared = withReport((r) => {
      r.findings = r.findings.map((f) => ({ ...f, introduced: false }));
    });
    const [row] = simulate(
      groupByPipeline([run(1, 10, '2026-12-01T10:00:00.000Z', compared)]),
      'high',
      'new',
    );
    expect(row?.simulated.blocking).toBe(0);
    expect(row?.compared).toBe(false);
  });

  it('keeps a failed scanner failing', () => {
    const broken = withReport((r) => {
      r.findings = [];
      const first = r.tools[0];
      if (first !== undefined) first.status = 'failed';
    });
    const [row] = simulate(
      groupByPipeline([run(1, 10, '2026-12-01T10:00:00.000Z', broken)]),
      'none',
      'all',
    );
    expect(row?.simulated.status).toBe('failed');
  });
});

describe('freshness', () => {
  it('flags scanners older than the pinned version only', () => {
    const tool = base.tools.find((t) => t.version !== undefined);
    expect(tool).toBeDefined();
    const name = tool?.name ?? '';
    const groups = groupByPipeline([run(1, 10, '2026-12-01T10:00:00.000Z')]);
    expect(freshness(groups, { [name]: '999.0.0' })[0]?.outdated).toEqual([name]);
    expect(freshness(groups, { [name]: '0.0.1' })[0]?.outdated).toEqual([]);
    expect(freshness(groups, { notrun: '1.0.0' })[0]?.versions['notrun']).toBeUndefined();
  });

  it('compares versions numerically and never flags what it cannot parse', () => {
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('v8.30.1', '8.30.1')).toBe(0);
    expect(compareVersions('3.4.15', '3.4.5')).toBeGreaterThan(0);
    expect(compareVersions('dev', '1.0.0')).toBe(0);
  });
});

describe('topCwes', () => {
  it('ranks weaknesses with MITRE and OWASP links, ignoring suppressed findings', () => {
    const report = withReport((r) => {
      const [a, b, c] = r.findings;
      if (a === undefined || b === undefined || c === undefined)
        throw new Error('sample too small');
      const active = (f: typeof a): typeof a => {
        const copy = { ...f };
        delete copy.suppression;
        return copy;
      };
      r.findings = [
        { ...active(a), cwe: ['CWE-89'] },
        { ...active(b), cwe: ['CWE-89', 'CWE-4242'] },
        {
          ...c,
          cwe: ['CWE-78'],
          suppression: {
            type: 'risk-acceptance',
            reason: 'accepted',
            approvedBy: ['security'],
            expires: '2027-01-01',
          },
        },
      ];
    });
    const entries = topCwes(
      groupByPipeline([
        run(1, 10, '2026-12-01T10:00:00.000Z', report),
        run(2, 20, '2026-12-01T10:00:00.000Z', report),
      ]),
    );
    expect(entries.map((e) => [e.id, e.findings, e.pipelines])).toEqual([
      ['CWE-89', 4, 2],
      ['CWE-4242', 2, 2],
    ]);
    expect(entries[0]).toMatchObject({
      name: 'SQL injection',
      mitreUrl: 'https://cwe.mitre.org/data/definitions/89.html',
      owaspUrl:
        'https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html',
    });
    expect(entries[1]?.owaspUrl).toBeUndefined();
  });
});
