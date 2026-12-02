// Actual native installer installation, host-terminal execution and removal.
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
  run('xvfb-run', ['-a', '-s', '-screen 0 1280x900x24', 'dbus-run-session', '--', process.env.WASH_TEST_PYTHON ?? 'python3', join(root, 'tests/packaging/linux-desktop.py'), '--entry', join(root, 'deliverables', base)], { APPIMAGE_EXTRACT_AND_RUN: '1', WASH_TEST_DESKTOP: '1', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', GSK_RENDERER: 'cairo' });
  const prefix = await mkdtemp(join(tmpdir(), 'wash appimage menu '));
  try {
    run(join(root, 'deliverables', base), ['--install-app', '--prefix', prefix], { APPIMAGE_EXTRACT_AND_RUN: '1' });
    const menu = join(prefix, 'share/applications/io.github.aliazadi1776.Wash.desktop');
    const entry = await readFile(menu, 'utf8');
    if (!entry.includes(`${base}" --app`) || !entry.includes('Terminal=false')) throw new Error('AppImage menu does not launch the persistent AppImage file as an app.');
    run('desktop-file-validate', [menu]);
    await readFile(join(prefix, 'share/icons/hicolor/scalable/apps/wash-ssh.svg'));
    run(join(root, 'deliverables', base), ['--uninstall-app', '--prefix', prefix], { APPIMAGE_EXTRACT_AND_RUN: '1' });
    if (await readFile(menu).then(() => true, () => false)) throw new Error('AppImage menu remains after integration removal.');
  } finally { await rm(prefix, { recursive: true, force: true }); }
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
