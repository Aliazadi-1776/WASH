// Expand test paths in Node so cmd.exe, PowerShell and POSIX shells run the same set.
import { globSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const group = process.argv[2] ?? 'unit';
const patterns = { unit: 'packages/tui/dist/**/*.test.js', integration: 'tests/integration/*.test.mjs', portable: 'tests/portable/*.test.mjs' };
if (!Object.hasOwn(patterns, group)) throw new Error(`Unknown test group: ${group}`);
const files = [...globSync(patterns[group])].sort();
if (!files.length) throw new Error(`No ${group} tests found. Build first.`);
const result = spawnSync(process.execPath, ['--experimental-ffi', '--test', ...(group === 'unit'
  ? ['--test-isolation=none'] : ['--test-concurrency=1']), ...files], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
