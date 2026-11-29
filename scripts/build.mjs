// Cross-platform source build. A desktop installation is optional.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 26 || (major === 26 && minor < 4)) throw new Error('Node >=26.4 is required.');
const release = process.argv.includes('--release');
for (const [program, args] of [
  ['cargo', ['build', '--workspace', '--locked', ...(release ? ['--release'] : [])]],
  [process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/tui/tsconfig.json']],
]) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
