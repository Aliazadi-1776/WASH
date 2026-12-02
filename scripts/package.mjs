// Portable native bundle: release engine, compiled TUI, production modules, Node.
// No user config, keyring, SSH files, test results or development cache is copied.
import { cp, copyFile, mkdir, readFile, readdir, rm, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const info = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const windows = process.platform === 'win32';
if (!windows && process.platform !== 'linux') throw new Error('Portable packages currently target Linux and Windows.');
const name = `WASH-v${info.version}-${process.platform}-${process.arch}`;
const output = join(root, 'deliverables');
const stage = join(output, name);
const profile = process.argv.includes('--debug') ? 'debug' : 'release';
const engine = windows ? 'wash-engine.exe' : 'wash-engine';
await access(join(root, 'target', profile, engine));
await access(join(root, 'packages/tui/dist/main.js'));
await mkdir(output, { recursive: true });
await rm(stage, { recursive: true, force: true });
await mkdir(join(stage, 'lib'), { recursive: true });
await copyFile(join(root, 'target', profile, engine), join(stage, 'lib', engine));
for (const file of ['package.json', 'README.md', 'CHANGELOG.md', 'THIRD-PARTY-NOTICES.md']) await copyFile(join(root, file), join(stage, file));
for (const directory of ['bin', 'assets', 'docs', 'packages/tui/dist']) {
  await cp(join(root, directory), join(stage, directory), {
    recursive: true, filter: source => !source.endsWith('WORK-STATE.md') && !source.endsWith('.test.js') && !/[\\/]upstream-[^/\\]*\.txt$/u.test(source),
  });
}
if (windows) await copyFile(join(root, 'target', profile, 'wash-app.exe'), join(stage, 'bin/wash-app.exe'));
else await copyFile(join(root, 'target', profile, 'wash-window'), join(stage, 'lib/wash-window'));
await mkdir(join(stage, 'scripts'), { recursive: true });
for (const file of ['launch.mjs', 'install.mjs']) await copyFile(join(root, 'scripts', file), join(stage, 'scripts', file));
const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
for (const [path, item] of Object.entries(lock.packages)) {
  if (!path.startsWith('node_modules/') || item.dev) continue;
  if (!await access(join(root, path)).then(() => true, () => false)) continue; // other-platform optional modules
  await cp(join(root, path), join(stage, path), { recursive: true });
}
const runtime = join(stage, 'tools/node');
await mkdir(windows ? runtime : join(runtime, 'bin'), { recursive: true });
await copyFile(process.execPath, join(runtime, windows ? 'node.exe' : 'bin/node'));
const candidates = [join(dirname(process.execPath), 'LICENSE'), join(dirname(process.execPath), '../LICENSE'),
  join(dirname(process.execPath), '../share/doc/node/LICENSE')];
const license = await (async () => { for (const path of candidates) if (await access(path).then(() => true, () => false)) return path; })();
if (!license) throw new Error('Node LICENSE was not found next to the runtime. Use an official Node distribution.');
await copyFile(license, join(runtime, 'LICENSE'));
await writeFile(join(runtime, 'VERSION'), `${process.version}\n`);
const host = /^host: (.+)$/mu.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1];
if (!host) throw new Error('Cannot identify the Rust target for dependency notices.');
const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--format-version=1', '--locked', '--offline', '--filter-platform', host], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
for (const item of metadata.packages.filter(item => item.source)) {
  const directory = dirname(item.manifest_path);
  const destination = join(stage, 'licenses/rust', `${item.name}-${item.version}`);
  await mkdir(destination, { recursive: true });
  for (const file of await readdir(directory)) {
    if (/^(LICENSE|LICENCE|COPYING|NOTICE)([._-].*)?$/iu.test(file)) await cp(join(directory, file), join(destination, file), { recursive: true });
  }
  await writeFile(join(destination, 'package.json'), JSON.stringify({ name: item.name, version: item.version, license: item.license, repository: item.repository }, null, 2));
}
const archive = join(output, `${name}${windows ? '.zip' : '.tar.gz'}`);
await rm(archive, { force: true });
if (windows) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; Compress-Archive -LiteralPath $env:WASH_PACKAGE_STAGE -DestinationPath $env:WASH_PACKAGE_ARCHIVE -CompressionLevel Optimal"], {
    env: { ...process.env, WASH_PACKAGE_STAGE: stage, WASH_PACKAGE_ARCHIVE: archive }, stdio: 'inherit',
  });
} else execFileSync('tar', ['-czf', archive, '-C', output, name], { stdio: 'inherit' });
const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
await writeFile(`${archive}.sha256`, `${digest}  ${archive.split(/[\\/]/u).at(-1)}\n`);
console.log(`${archive}\nSHA256 ${digest}`);
