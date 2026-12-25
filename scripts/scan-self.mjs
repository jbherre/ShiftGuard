// Scans this repository with the task just built: node scripts/scan-self.mjs <folder of the task>
// The task writes its result as a logging command and always exits with 0, so this one reads it.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Not scanned, and why. No file of a repository can tell the task to skip a folder. */
const LEFT_OUT = [
  /^demo\//, // vulnerable on purpose, with its own pipeline
  /\/test\/fixtures\//, // output of scanners, as test data
  /^tasks\/shiftguard\/(test\/)?rules\//, // the patterns that the rules look for
  /^design\//, // prototype with invented data: it is not in any package
];

const task = resolve(process.argv[2] ?? '.out/extension/tasks/shiftguard');
const temp = mkdtempSync(join(tmpdir(), 'shiftguard-self-'));
const sources = join(temp, 'src');
try {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
  for (const file of files) {
    if (file !== '' && !LEFT_OUT.some((r) => r.test(file))) cpSync(file, join(sources, file));
  }
  console.log(`Scanning ${readdirSync(sources, { recursive: true }).length} files and folders`);
  const { stdout, status } = spawnSync(process.execPath, [join(task, 'dist/index.js')], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { AGENT_TEMPDIRECTORY: temp, ...process.env, BUILD_SOURCESDIRECTORY: sources },
  });
  console.log(stdout);
  const result = /##vso\[task\.complete result=(\w+)/.exec(stdout)?.[1];
  process.exitCode = status === 0 && ['Succeeded', 'SucceededWithIssues'].includes(result) ? 0 : 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
