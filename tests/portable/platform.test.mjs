import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createTestRenderer } from '@opentui/core/testing';
import { EngineClient } from '../../packages/tui/dist/ipc/client.js';
import { WashApp } from '../../packages/tui/dist/app.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const {version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const engine = join(root, 'target/debug', process.platform === 'win32' ? 'wash-engine.exe' : 'wash-engine');
const run = (file, args) => execFileSync(process.execPath, [join(root, file), ...args], { cwd: root, encoding: 'utf8' });
test('source CLI works without app installation; app installer handles spaces and preserves edited files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'wash app test '));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const prefix = join(directory, 'install');
  const desktop = join(directory, 'menu');
  assert.equal(run('scripts/launch.mjs', ['--version']).trim(), `WASH ${version}`);
  assert.match(run('scripts/launch.mjs', ['--help']), /Ctrl\+Space/u);
  run('scripts/install.mjs', ['--prefix', prefix, '--desktop-dir', desktop]);
  const wrapper = join(prefix, 'bin', process.platform === 'win32' ? 'wash-ssh.cmd' : 'wash-ssh');
  if (process.platform === 'linux') {
    const entry = join(desktop, 'io.github.aliazadi1776.Wash.desktop');
    const contents = await readFile(entry, 'utf8');
    assert.match(contents, /Terminal=false/u);
    assert.match(contents, /StartupWMClass=io\.github\.aliazadi1776\.Wash/u);
    assert.match(contents, /Exec=.*wash-app/u);
    execFileSync('desktop-file-validate', [entry]);
    assert.equal(execFileSync(wrapper, ['--version'], { encoding: 'utf8' }).trim(), `WASH ${version}`);
    assert.equal(execFileSync(join(prefix, 'bin/wash-app'), ['--version'], { encoding: 'utf8' }).trim(), `WASH ${version}`);
  } else {
    const link = join(desktop, 'WASH.lnk');
    assert.ok((await readFile(link)).length > 100);
    const identity = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:WASH_TEST_LINK); $s.TargetPath; (New-Object -ComObject Shell.Application).NameSpace((Split-Path $env:WASH_TEST_LINK)).ParseName((Split-Path $env:WASH_TEST_LINK -Leaf)).ExtendedProperty("System.AppUserModel.ID")'], {
      env: { ...process.env, WASH_TEST_LINK: link }, encoding: 'utf8',
    });
    assert.match(identity, /wash-app\.exe/u);
    assert.match(identity, /io\.github\.aliazadi1776\.Wash/u);
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'tests/packaging/windows-desktop.ps1'), '-Root', root], { stdio: 'inherit' });
    // cmd.exe's /s quoting rules require the outer quote pair as well.
    const result = execFileSync('cmd.exe', ['/d', '/s', '/c', `""${wrapper}" --version"`], { encoding: 'utf8', windowsVerbatimArguments: true });
    assert.ok(result.includes(`WASH ${version}`));
  }
  await writeFile(wrapper, 'user-edited launcher');
  run('scripts/install.mjs', ['--prefix', prefix, '--uninstall']);
  assert.equal(await readFile(wrapper, 'utf8'), 'user-edited launcher');
  await assert.rejects(access(join(prefix, 'share/wash/install.json')));
  if (process.platform === 'linux') await assert.rejects(access(join(prefix, 'bin/wash-app')));
});

test('native OpenSSH in PTY/ConPTY authenticates, resizes and keeps two split sessions independent', { timeout: 45000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'wash-portable-'));
  const password = randomBytes(24).toString('hex');
  const peer = spawn(process.env.WASH_TEST_PYTHON ?? 'python3', [join(root, 'tests/integration/password-server.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
  let peerLog = '';
  peer.stderr.on('data', bytes => { peerLog = (peerLog + bytes).slice(-4096); });
  t.after(async () => { peer.kill(); await rm(directory, { recursive: true, force: true }); });
  const ready = new Promise((resolve, reject) => {
    let data = '';
    peer.stdout.on('data', bytes => { data += bytes; const i = data.indexOf('\n'); if (i >= 0) { try { resolve(JSON.parse(data.slice(0, i))); } catch (error) { reject(error); } } });
    peer.once('error', reject); peer.once('exit', () => reject(new Error(`Loopback peer exited: ${peerLog}`)));
  });
  peer.stdin.end(JSON.stringify({ password }) + '\n');
  const { port, publicKey } = await ready;
  const known = join(directory, 'known_hosts');
  const config = join(directory, 'ssh_config');
  await writeFile(known, `[127.0.0.1]:${port} ${publicKey}\n`);
  const sshPath = path => path.replaceAll('\\', '/');
  await writeFile(config, `Host portable-fixture\n HostName 127.0.0.1\n Port ${port}\n User wash-test\n UserKnownHostsFile "${sshPath(known)}"\n GlobalKnownHostsFile none\n StrictHostKeyChecking yes\n LogLevel ERROR\n ConnectTimeout 5\n`);
  const client = new EngineClient(engine, { env: { ...process.env, WASH_CONFIG_DIR: join(directory, 'wash') } });
  const ui = await createTestRenderer({ width: 110, height: 32, kittyKeyboard: true, exitOnCtrlC: false });
  const app = new WashApp(ui.renderer, client, () => {});
  t.after(async () => { await app.dispose(); await client.shutdown(); await ui.dispose(); });
  const until = async (predicate, label) => {
    for (let n = 0; n < 600; n++) { await ui.renderOnce(); if (predicate()) return; await delay(20); }
    throw new Error(`${label}\n${app.terminal.screen().text}\n${peerLog}`);
  };
  await client.hello();
  const profile = { id: 'portable', name: 'Loopback test', target: 'portable-fixture', config, auth: 'password', favorite: false, group: 'Test' };
  await client.saveProfile(profile);
  await app.initialize();
  await app.connect({ target: profile.target, config, auth: 'password' });
  await until(() => app.terminal.screen().text.toLowerCase().includes('password:'), 'interactive password prompt');
  await ui.mockInput.typeText(password); ui.mockInput.pressEnter();
  await until(() => app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'), 'authenticated SSH channel');
  assert.ok(!app.terminal.screen().text.includes(password));
  const first = app.activePaneId, session = app.bridge.session;
  await app.split('vertical', null); ui.mockInput.pressKey('F4');
  await until(() => ui.renderer.root.findDescendantById('command-search').focused, 'saved picker');
  ui.mockInput.pressEnter();
  await until(() => app.terminal.screen().text.toLowerCase().includes('password:'), 'second independent password prompt');
  await ui.mockInput.typeText(password); ui.mockInput.pressEnter();
  await until(() => app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'), 'second authenticated SSH channel');
  assert.equal(app.paneCount, 2); assert.equal(app.tabCount, 1); assert.notEqual(app.bridge.session, session);
  ui.resize(100, 30); app.focusPane(first); assert.equal(app.bridge.session, session);
  await ui.mockInput.typeText('ping'); ui.mockInput.pressEnter();
  await until(() => app.terminal.screen().text.includes('__PASSWORD_CHANNEL_PONG__'), 'first SSH channel survives split and resize');
});
