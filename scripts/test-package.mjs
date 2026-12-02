// Exercise the produced bundle with its own runtime and engine, outside source paths.
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { apply } from '../packages/tui/dist/update/install.js';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const windows = process.platform === 'win32';
const stage = join(root, `deliverables/WASH-v${version}-${process.platform}-${process.arch}`);
const node = join(stage, 'tools/node', windows ? 'node.exe' : 'bin/node');
function run(program, args, extra = {}) {
  const result = spawnSync(program, args, { cwd: stage, env: { ...process.env, ...extra }, encoding: 'utf8', timeout: 45000 });
  if (result.error || result.status !== 0) throw new Error(`${result.error?.message ?? result.status}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}
if (run(node, ['scripts/launch.mjs', '--version']).trim() !== `WASH ${version}`) throw new Error('Packaged CLI version mismatch.');
if (run(join(stage, 'lib', windows ? 'wash-engine.exe' : 'wash-engine'), ['--version']).trim() !== `wash-engine ${version}`) throw new Error('Packaged engine version mismatch.');
if (windows) {
  // The CI image already has Visual C++ installed. Audit PE imports as well as
  // running the app, so that dependency cannot accidentally hide on the runner.
  for (const binary of ['lib/wash-engine.exe', 'bin/wash-app.exe']) {
    const data = await readFile(join(stage, binary));
    const pe = data.readUInt32LE(0x3c), optional = pe + 24;
    const directory = optional + (data.readUInt16LE(optional) === 0x20b ? 112 : 96);
    const sections = optional + data.readUInt16LE(pe + 20);
    if (binary === 'bin/wash-app.exe' && data.readUInt16LE(optional + 68) !== 2) throw new Error('WASH desktop launcher is not a GUI subsystem executable.');
    const offset = rva => {
      for (let i = 0; i < data.readUInt16LE(pe + 6); i++) {
        const section = sections + i * 40;
        const address = data.readUInt32LE(section + 12);
        const size = Math.max(data.readUInt32LE(section + 8), data.readUInt32LE(section + 16));
        if (rva >= address && rva < address + size) return data.readUInt32LE(section + 20) + rva - address;
      }
      throw new Error('Invalid PE import address.');
    };
    const imports = [];
    for (let descriptor = offset(data.readUInt32LE(directory + 8)); data.readUInt32LE(descriptor + 12); descriptor += 20) {
      const start = offset(data.readUInt32LE(descriptor + 12));
      imports.push(data.toString('ascii', start, data.indexOf(0, start)));
    }
    if (imports.some(name => /vcruntime|msvcp\d|msvcr\d/iu.test(name))) throw new Error(`${binary} requires a separate Visual C++ runtime: ${imports.join(', ')}`);
  }
  console.log('PASS: Windows engine and GUI launcher import only system libraries; no separate Visual C++ runtime');
}
const output = run(join(root, 'target/debug/examples', windows ? 'host-smoke.exe' : 'host-smoke'), [stage], { WASH_NODE: node });
if (!output.includes('PASS:')) throw new Error(output);
if (!windows) {
  console.log(run('xvfb-run', ['-a', '-s', '-screen 0 1280x900x24', 'dbus-run-session', '--', process.env.WASH_TEST_PYTHON ?? 'python3', join(root, 'tests/packaging/linux-desktop.py'), '--root', stage], { WASH_TEST_DESKTOP: '1', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', GSK_RENDERER: 'cairo' }));
}
console.log(`PASS: ${process.platform}/${process.arch} portable runtime, CLI, engine and real host PTY/ConPTY`);

if (!windows) {
  const temporary = await mkdtemp(join(tmpdir(), 'wash update install '));
  try {
    const name = `WASH-v${version}-linux-x64.tar.gz`, archive = join(root, 'deliverables', name);
    const data = await readFile(archive);
    const release = {version, name, size:data.length, sha256:createHash('sha256').update(data).digest('hex'), url:'', page:''};
    const result = await apply(archive, release, {kind:'bundle', root:stage, prefix:temporary});
    const installed = join(temporary, 'share/wash/bundles', version);
    if (!result.restart || !result.message.includes('installed')) throw new Error('Updater did not produce an installed payload.');
    const manifest = JSON.parse(await readFile(join(temporary, 'share/wash/install.json'), 'utf8'));
    if (resolve(manifest.source) !== resolve(installed)) throw new Error('Updater did not repoint the app launcher.');
    if (run(join(installed, 'tools/node/bin/node'), [join(installed, 'scripts/launch.mjs'), '--version']).trim() !== `WASH ${version}`) throw new Error('Updated bundle cannot launch.');
    console.log('PASS: verified release archive installed as a separate version, app launcher switched and updated CLI launched');
  } finally { await rm(temporary, {recursive:true, force:true}); }
}
