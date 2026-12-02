// Cross-platform source build. A desktop installation is optional.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 26 || (major === 26 && minor < 4)) throw new Error('Node >=26.4 is required.');
const release = process.argv.includes('--release');
const cliOnly = process.argv.includes('--cli-only');
const buildEnv = { ...process.env };
const localDesktopSdk = join(root, 'tools/desktop-dev/root/usr/lib/x86_64-linux-gnu/pkgconfig');
if (process.platform === 'linux' && existsSync(localDesktopSdk)) {
  buildEnv.PKG_CONFIG_PATH = [localDesktopSdk, buildEnv.PKG_CONFIG_PATH].filter(Boolean).join(':');
}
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
  ['cargo', ['build', ...(cliOnly ? ['-p', 'wash-engine'] : ['--workspace']), '--locked', ...(release ? ['--release'] : [])]],
  [process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'packages/tui/tsconfig.json']],
]) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', env: buildEnv });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
