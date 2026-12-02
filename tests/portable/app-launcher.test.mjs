import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, rm, symlink, access, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const id = 'io.github.aliazadi1776.Wash';
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;

test('Linux desktop launchers give the host WASH identity and preserve literal arguments', { skip: process.platform !== 'linux' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "wash desktop ' test "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = join(directory, 'bundle');
  const commands = join(directory, 'commands');
  await mkdir(join(bundle, 'bin'), { recursive: true });
  await mkdir(commands);
  await symlink('/usr/bin/dirname', join(commands, 'dirname'));
  await copyFile(join(root, 'bin/wash-app'), join(bundle, 'bin/wash-app'));
  const capture = join(directory, 'capture.mjs');
  await writeFile(capture, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const stub = `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(capture)} "$@"\n`;
  await writeFile(join(bundle, 'bin/wash-ssh'), stub, { mode: 0o755 });
  for (const host of ['ptyxis', 'kitty', 'foot', 'xterm']) await writeFile(join(commands, host), stub, { mode: 0o755 });
  const args = ['--ssh', 'user@some host', '; touch /tmp/wash-should-not-exist', '$(id)', 'سرور'];
  const entry = join(bundle, 'bin/wash-ssh');
  const env = { ...process.env, PATH: commands, WAYLAND_DISPLAY: 'wayland-test', DISPLAY: ':test', WASH_TERMINAL: '' };
  const launch = (extra, forwarded = args, executable = join(bundle, 'bin/wash-app')) => JSON.parse(execFileSync(executable, forwarded, {
    cwd: directory, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }));

  await t.test('Ptyxis launches a standalone host with the desktop app id', () => {
    assert.deepEqual(launch({}), ['--standalone', `--gapplication-app-id=${id}`, '--new-window', '--title=WASH', `--working-directory=${directory}`, '--', entry, ...args]);
  });
  await t.test('kitty uses its documented Wayland app id / X11 class', () => {
    assert.deepEqual(launch({ WASH_TERMINAL: 'kitty' }), ['--class', id, '--name', id, '--title', 'WASH', entry, ...args]);
  });
  await t.test('foot uses its native Wayland app id', () => {
    assert.deepEqual(launch({ WASH_TERMINAL: 'foot' }), [`--app-id=${id}`, '--title=WASH', '--', entry, ...args]);
  });
  await t.test('xterm uses the matching X11 WM_CLASS', () => {
    assert.deepEqual(launch({ WASH_TERMINAL: 'xterm' }), ['-class', id, '-name', id, '-T', 'WASH', '-e', entry, ...args]);
  });
  await t.test('host fallback selects an available identity-capable terminal', async () => {
    await rm(join(commands, 'ptyxis'));
    assert.equal(launch({})[0], '--class');
    await rm(join(commands, 'kitty'));
    assert.equal(launch({})[0], `--app-id=${id}`);
    assert.equal(launch({ WAYLAND_DISPLAY: '' })[0], '-class');
  });
  await t.test('missing display, incompatible hosts and shell command overrides fail clearly', async () => {
    for (const extra of [{ WAYLAND_DISPLAY: '', DISPLAY: '' }, { WASH_TERMINAL: 'foot', WAYLAND_DISPLAY: '' }, { WASH_TERMINAL: 'xterm', DISPLAY: '' }, { WASH_TERMINAL: `touch ${directory}/injected` }]) {
      assert.throws(() => launch(extra), error => error.status === 1 && /WASH_TERMINAL|needs|No graphical display/u.test(error.stderr));
    }
    await assert.rejects(access(join(directory, 'injected')));
    await rm(join(commands, 'foot'));
    await rm(join(commands, 'xterm'));
    assert.throws(() => launch({}), error => error.status === 1 && /Install Ptyxis or kitty/u.test(error.stderr));
  });
  await t.test('version/help remain usable headlessly', () => {
    assert.deepEqual(launch({ WAYLAND_DISPLAY: '', DISPLAY: '' }, ['--version']), ['--version']);
    assert.deepEqual(launch({ WAYLAND_DISPLAY: '', DISPLAY: '' }, ['--help']), ['--help']);
  });
  await t.test('AppImage desktop launch shares the launcher; CLI help bypasses the host', async () => {
    const appdir = join(directory, 'AppDir');
    const lib = join(appdir, 'usr/lib');
    await mkdir(lib, { recursive: true });
    await symlink(bundle, join(lib, 'wash'));
    await copyFile(join(root, 'packaging/linux/AppRun'), join(appdir, 'AppRun'));
    await chmod(join(appdir, 'AppRun'), 0o755);
    await writeFile(join(commands, 'ptyxis'), stub, { mode: 0o755 });
    const result = launch({ APPDIR: appdir }, args, join(appdir, 'AppRun'));
    assert.deepEqual(result.slice(0, 4), ['--standalone', `--gapplication-app-id=${id}`, '--new-window', '--title=WASH']);
    assert.deepEqual(result.slice(-args.length), args);
    assert.deepEqual(launch({ APPDIR: appdir }, ['--app', ...args], join(appdir, 'AppRun')), result);
    assert.deepEqual(launch({ APPDIR: appdir, WAYLAND_DISPLAY: '', DISPLAY: '' }, ['--help'], join(appdir, 'AppRun')), ['--help']);
  });
});
