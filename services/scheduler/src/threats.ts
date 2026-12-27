// Which accepted vulnerabilities became more dangerous, according to public lists. The whole lists
// are downloaded: asking about each CVE would tell a third party what this company has accepted.
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';

/** kev: somebody is exploiting it (CISA). epss: somebody will probably do it in 30 days (FIRST). */
export type Threat = 'kev' | 'epss';

/** The official copy of CISA: its website turns away some automated clients. */
export const KEV_URL =
  'https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json';
export const EPSS_URL = 'https://epss.empiricalsecurity.com/epss_scores-current.csv.gz';
/** Probability from which it is worth looking again. */
export const EPSS_LIMIT = 0.1;

const kevSchema = z.object({
  vulnerabilities: z.array(z.object({ cveID: z.string() })).min(1),
});

export function exploited(json: string, cves: ReadonlySet<string>): string[] {
  const { vulnerabilities } = kevSchema.parse(JSON.parse(json));
  return vulnerabilities.map((v) => v.cveID).filter((id) => cves.has(id));
}

export function likely(csvGz: Uint8Array, cves: ReadonlySet<string>): string[] {
  const lines = gunzipSync(csvGz, { maxOutputLength: 200_000_000 }).toString('utf8').split(/\r?\n/);
  const header = lines.findIndex((line) => line.startsWith('cve,epss,'));
  // A page of error or another format is not "nothing is dangerous".
  if (header < 0 || !lines[header + 1]?.startsWith('CVE-')) throw new Error('Unknown EPSS format');
  return lines.slice(header + 1).flatMap((line) => {
    const [cve = '', score] = line.split(',');
    return cves.has(cve) && Number(score) >= EPSS_LIMIT ? [cve] : [];
  });
}
