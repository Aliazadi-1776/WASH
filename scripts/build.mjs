// Cross-platform source build. A desktop installation is optional.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 26 || (major === 26 && minor < 4)) throw new Error('Node >=26.4 is required.');
const release = process.argv.includes('--release');
const buildEnv = { ...process.env };
if (release && process.platform === 'win32') {
  // Portable MSVC builds carry the CRT instead of requiring VCRUNTIME140.dll.
  // https://doc.rust-lang.org/reference/linkage.html#static-and-dynamic-c-runtimes
  if (buildEnv.CARGO_ENCODED_RUSTFLAGS !== undefined) {
    buildEnv.CARGO_ENCODED_RUSTFLAGS += '\x1f-C\x1ftarget-feature=+crt-static';
  } else {
    buildEnv.RUSTFLAGS = `${buildEnv.RUSTFLAGS ?? ''} -C target-feature=+crt-static`.trim();
  }
}
for (const [program, args] of [
  ['cargo', ['build', '--workspace', '--locked', ...(release ? ['--release'] : [])]],
  [process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/tui/tsconfig.json']],
]) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', env: buildEnv });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
