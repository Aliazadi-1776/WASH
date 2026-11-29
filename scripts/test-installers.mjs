// Actual native installer installation, host-terminal execution and removal.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
function run(program, args, extra = {}) {
  const result = spawnSync(program, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...extra } });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} exited with ${result.status}`);
}
if (process.platform === 'win32') {
  if (!process.env.CI) throw new Error('Run native installer QA in a disposable Windows CI/VM with CI=1.');
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'tests/packaging/windows-install.ps1'), '-Root', root, '-Version', version]);
} else {
  const base = `WASH-v${version}-linux-x86_64.AppImage`;
  run(join(root, 'deliverables', base), ['--version'], { APPIMAGE_EXTRACT_AND_RUN: '1' });
  run(join(root, 'target/debug/examples/host-smoke'), [root], {
    WASH_TEST_ENTRY: join(root, 'deliverables', base), APPIMAGE_EXTRACT_AND_RUN: '1',
  });
  for (const [image, format] of [['ubuntu:24.04', 'deb'], ['fedora:44', 'rpm']]) {
    run('docker', ['run', '--rm', '--cpus=2', '--memory=2g', '-v', `${root}:/work:ro`,
      '-e', `WASH_VERSION=${version}`, '-e', `WASH_FORMAT=${format}`, image,
      '/bin/bash', '/work/tests/packaging/linux-install.sh']);
  }
}
console.log(`PASS: ${process.platform} native installer install, real terminal startup and uninstall`);
