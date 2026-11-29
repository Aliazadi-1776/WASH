// Exercise the produced bundle with its own runtime and engine, outside source paths.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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
const output = run(join(root, 'target/debug/examples', windows ? 'host-smoke.exe' : 'host-smoke'), [stage], { WASH_NODE: node });
if (!output.includes('PASS:')) throw new Error(output);
console.log(`PASS: ${process.platform}/${process.arch} portable runtime, CLI, engine and real host PTY/ConPTY`);
