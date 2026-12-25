// Every page of the documentation is in English (X.md) and Spanish (X.es.md), with the same
// structure, and no link inside the repository is broken. With --fix-anchors, an anchor written in
// the other language is changed for the heading in the same position.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

/** One page for both languages, or a template that GitHub fills in. */
const ALONE = new Set([
  '.github/pull_request_template.md',
  'docs/marketplace-overview.md',
  'governance/overview.md',
]);
const fix = process.argv.includes('--fix-anchors');
const pages = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.md'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((f) => f !== '' && existsSync(f));
const problems = [];

const withoutCode = (text) => text.replace(/^( *)(```|~~~)[\s\S]*?^\1\2/gm, '');
const slug = (heading) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
const cache = new Map();
function anchorsOf(file) {
  if (!cache.has(file)) {
    const seen = new Map();
    cache.set(
      file,
      [...withoutCode(readFileSync(file, 'utf8')).matchAll(/^(#{1,6}) +(.+?) *$/gm)].map((m) => {
        const id = slug(m[2]);
        const times = seen.get(id) ?? 0;
        seen.set(id, times + 1);
        return { level: m[1].length, id: times === 0 ? id : `${id}-${times}` };
      }),
    );
  }
  return cache.get(file);
}
const twinOf = (file) =>
  file.endsWith('.es.md') ? file.replace(/\.es\.md$/, '.md') : file.replace(/\.md$/, '.es.md');

for (const page of pages) {
  if (!ALONE.has(page)) {
    const twin = twinOf(page);
    if (!existsSync(twin)) problems.push(`${page}: ${twin} is missing`);
    else if (!page.endsWith('.es.md')) {
      const levels = (file) => anchorsOf(file).map((a) => a.level).join(''); // prettier-ignore
      if (levels(page) !== levels(twin)) problems.push(`${page}: other headings than ${twin}`);
    }
  }
  let text = readFileSync(page, 'utf8');
  for (const [, target] of withoutCode(text).matchAll(/\]\(([^)\s]+)/g)) {
    if (/^[a-z]+:/i.test(target)) continue;
    const [path, anchor] = target.split('#');
    const file = path === '' ? page : normalize(join(dirname(page), decodeURI(path)));
    if (!existsSync(file)) {
      problems.push(`${page}: ${target} does not exist`);
      continue;
    }
    if (anchor === undefined || !file.endsWith('.md')) continue;
    const wanted = decodeURIComponent(anchor);
    if (anchorsOf(file).some((a) => a.id === wanted)) continue;
    const at = existsSync(twinOf(file)) ? anchorsOf(twinOf(file)).findIndex((a) => a.id === wanted) : -1; // prettier-ignore
    if (fix && at >= 0)
      text = text.replaceAll(`](${target})`, `](${path}#${anchorsOf(file)[at].id})`);
    else problems.push(`${page}: ${target} has no such heading`);
  }
  if (fix) writeFileSync(page, text);
}
for (const p of problems) console.error(p);
console.log(`${pages.length} pages, ${problems.length} problem(s)`);
process.exitCode = problems.length === 0 ? 0 : 1;
