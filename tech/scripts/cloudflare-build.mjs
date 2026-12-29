import { mkdtemp, writeFile, rm, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = '3.13';
const sha256 = '38aa33b325a2bc96a4c39409631212db55702f564250bcdbead180b3bf646389';
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: process.env, ...options });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status}): ${result.error?.message || ''}`);
};
const args = process.argv.slice(2);
const prepare = args.length===1 && args[0]==='--prepare-pandoc';
if (!prepare && (new Set(args).size !== args.length || args.some(arg => !['--build-only', '--check-scheduled'].includes(arg)))) {
  throw new Error('Supported arguments are --build-only and --check-scheduled.');
}
let directory;
try {
  process.env.TZ='Asia/Seoul';
  if(!prepare&&!args.includes('--build-only'))run(process.execPath,['scripts/test-ci.mjs']);
  const installed = spawnSync(process.env.PANDOC_PATH || 'pandoc', ['--version'], { encoding:'utf8' });
  if (installed.status !== 0 || installed.stdout.split(/\s+/)[1]!==version) {
    if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Install Pandoc or set PANDOC_PATH on this platform.');
    directory = await mkdtemp(join(tmpdir(), 'gambungi-pandoc-'));
    const response = await fetch(`https://github.com/jgm/pandoc/releases/download/${version}/pandoc-${version}-linux-amd64.tar.gz`, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`Official Pandoc download failed: HTTP ${response.status}`);
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(archive).digest('hex') !== sha256) throw new Error('Pandoc SHA256 mismatch.');
    const archivePath = join(directory, 'pandoc.tar.gz');
    await writeFile(archivePath, archive);
    run('tar', ['-xzf', archivePath, '--strip-components=2', '-C', directory, `pandoc-${version}/bin/pandoc`]);
    process.env.PANDOC_PATH = join(directory, 'pandoc');
  }
  console.log(JSON.stringify({stage:'production_toolchain',node:process.version,pandoc:version,sha:process.env.CF_PAGES_COMMIT_SHA||process.env.GITHUB_SHA||null,branch:process.env.CF_PAGES_BRANCH||null,tz:Intl.DateTimeFormat().resolvedOptions().timeZone}));
  if(prepare) {
    if(directory) {
      await appendFile(process.env.GITHUB_PATH,directory+'\n');
      directory=undefined; // Ephemeral GitHub runner, used by later isolated steps.
    }
  } else {
    run(process.execPath, ['--test', 'scripts/inline-code-render.test.mjs']);
    run(process.execPath, ['scripts/build.mjs', ...(args.includes('--check-scheduled') ? ['--check-scheduled'] : [])]);
  }
} finally {
  if (directory) await rm(directory, { recursive: true, force: true });
}
