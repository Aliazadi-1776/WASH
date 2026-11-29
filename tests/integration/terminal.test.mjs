import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createTestRenderer } from '@opentui/core/testing';
import { EngineClient } from '../../packages/tui/dist/ipc/client.js';
import { WashApp } from '../../packages/tui/dist/app.js';
import { sshFixture, enginePath, root } from './ssh-fixture.mjs';

async function harness(t, connectionTransform = (c) => c) {
  const fixture = await sshFixture();
  const client = new EngineClient(enginePath);
  const setup = await createTestRenderer({ width: 100, height: 30, exitOnCtrlC: false });
  let quit = false;
  const app = new WashApp(setup.renderer, client, () => { quit = true; });
  t.after(async () => {
    try { await app.dispose(); } finally { await client.shutdown(); await setup.dispose(); await fixture.close(); }
  });
  async function until(predicate, label = 'terminal state', timeout = 7000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      await setup.renderOnce();
      if (await predicate(app.terminal.screen())) return;
      await delay(15);
    }
    throw new Error(`Timed out waiting for ${label}.\n${app.terminal.screen().text}\n${fixture.log()}`);
  }
  async function enter(command) { await setup.mockInput.typeText(command); setup.mockInput.pressEnter(); }
  async function marker(name) {
    await enter(`printf '__WASH_%s__\\n' '${name}'`);
    await until((s) => s.text.includes(`__WASH_${name}__`), name);
  }
  async function snapshot(name) {
    await setup.renderOnce();
    await mkdir(join(root, 'test-results'), { recursive: true });
    await writeFile(join(root, 'test-results', `${name}.txt`), setup.captureCharFrame());
    await writeFile(join(root, 'test-results', `${name}.json`), JSON.stringify(setup.captureSpans(), null, 2));
  }
  await client.hello();
  await setup.renderOnce();
  const connection = await connectionTransform(fixture.connection, fixture);
  await app.connect(connection);
  return { fixture, client, setup, app, until, enter, marker, snapshot, quit: () => quit };
}

test('Bash, shell keys, raw UTF-8, bracketed paste and remote resize', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'), 'authenticated Bash prompt');
  await h.marker('bash');
  await h.enter(`printf '__SIZE_%s__\\n' "$(stty size)"`);
  await h.until((s) => s.text.includes('__SIZE_27 98__'), 'initial remote dimensions');
  h.setup.resize(112, 34);
  await h.until((s) => s.columns === 110 && s.rows === 31, 'native terminal resize');
  await h.enter(`printf '__RESIZE_%s__\\n' "$(stty size)"`);
  await h.until((s) => s.text.includes('__RESIZE_31 110__'), 'remote PTY resize');
  await h.enter(`printf '\\033[32mWASH 漢字 مرحبا café\\033[0m\\n'`);
  await h.until((s) => s.lines.some((line) => line.trim() === 'WASH 漢字 مرحبا café'), 'Unicode output');
  await h.enter('sleep 30');
  await delay(60);
  h.setup.mockInput.pressCtrlC();
  await h.marker('ctrl_c');
  await h.setup.mockInput.typeText("printf '__WORD_%s__\\n' WRONG");
  h.setup.mockInput.pressKey('w', { ctrl: true });
  await h.setup.mockInput.typeText('correct');
  h.setup.mockInput.pressEnter();
  await h.until((s) => s.text.includes('__WORD_correct__'), 'Ctrl+W sent to Bash');
  await h.setup.mockInput.pasteBracketedText("printf '__PASTE_%s__\\n' safe\n");
  await delay(60); await h.setup.renderOnce();
  assert.ok(!h.app.terminal.screen().text.includes('__PASTE_safe__'), 'bracketed paste must not auto-execute');
  h.setup.mockInput.pressEnter();
  await h.until((s) => s.text.includes('__PASTE_safe__'), 'paste executed on Enter');
  await h.snapshot('bash');
  h.setup.mockInput.pressKey('d', { ctrl: true });
  await h.until(() => h.app.bridge.status.state === 'exited', 'Ctrl+D / SSH exit');
  assert.match(h.app.bridge.status.message, /code 0/);
});

test('Zsh interactive input and shell-critical Ctrl+Z', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  await h.enter('zsh -f');
  await h.enter(`PS1='ZSH_TEST> '`);
  await h.enter(`printf '__ZSH_%s__\\n' "$ZSH_VERSION"`);
  await h.until((s) => /__ZSH_\d+\.\d+/.test(s.text), 'Zsh output');
  await h.enter('sleep 30'); await delay(60);
  h.setup.mockInput.pressKey('z', { ctrl: true });
  await h.until((s) => s.text.includes('suspended'), 'Zsh job suspension');
  await h.enter('kill %1');
  await h.snapshot('zsh');
});

for (const editor of ['vim', 'nvim']) {
  test(`${editor}: alternate screen, insert, arrow navigation and saved file`, async (t) => {
    const h = await harness(t);
    await h.until((s) => s.text.includes('WASH_TEST>'));
    const file = `${editor}-edit.txt`;
    await h.enter(`${editor} ${editor === 'vim' ? '-Nu NONE' : '--clean'} -n ${file}`);
    await h.until((s) => s.text.includes(file) && !s.text.includes('WASH_TEST>'), `${editor} full-screen buffer`);
    h.setup.mockInput.pressKey('i');
    await h.setup.mockInput.typeText(`WASH ${editor} ok`);
    h.setup.mockInput.pressArrow('left');
    await h.setup.mockInput.typeText('X');
    await h.until((s) => s.text.includes(`WASH ${editor} oXk`), `${editor} edited buffer`);
    await h.snapshot(editor);
    h.setup.mockInput.pressEscape();
    await delay(60); await h.setup.renderOnce();
    await h.setup.mockInput.typeText(':wq'); h.setup.mockInput.pressEnter();
    await h.until(async () => {
      try { return (await readFile(join(h.fixture.directory, file), 'utf8')) === `WASH ${editor} oXk\n`; }
      catch { return false; }
    }, `${editor} saved bytes`);
    await h.until((s) => s.text.trimEnd().endsWith('WASH_TEST>'), `${editor} exited to shell`);
    await h.marker(`${editor}_returned`);
    assert.ok(!h.app.terminal.screen().text.includes('[New File]'), 'alternate screen restored');
  });
}

test('Nano: edit, save prompt, write and return to shell', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  await h.enter('nano -I -w nano-edit.txt');
  await h.until((s) => s.text.includes('GNU nano'), 'Nano screen');
  await h.setup.mockInput.typeText('WASH nano saved');
  await h.until((s) => s.text.includes('WASH nano saved'), 'Nano edited buffer');
  h.setup.mockInput.pressKey('o', { ctrl: true });
  await h.until((s) => /File Name to Write|Write to File/.test(s.text), 'Nano filename prompt');
  h.setup.mockInput.pressEnter();
  await h.until((s) => s.text.includes('Wrote'), 'Nano write result');
  await h.snapshot('nano');
  h.setup.mockInput.pressKey('x', { ctrl: true });
  await h.until((s) => s.text.trimEnd().endsWith('WASH_TEST>'), 'Nano exited to shell');
  await h.marker('nano_returned');
  assert.equal(await readFile(join(h.fixture.directory, 'nano-edit.txt'), 'utf8'), 'WASH nano saved\n');
});

test('htop: real process view, sort navigation and resize', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  await h.enter('htop');
  await h.until((s) => s.text.includes('Tasks:') && s.text.includes('Load average:'), 'htop live process view');
  h.setup.mockInput.pressKey('F6');
  await h.until((s) => s.text.includes('Sort by'), 'htop sort menu');
  h.setup.mockInput.pressArrow('down'); h.setup.mockInput.pressEnter();
  h.setup.resize(112, 34);
  await h.until((s) => s.columns === 110 && s.rows === 31 && s.text.includes('Tasks:'), 'htop resized screen');
  await h.snapshot('htop');
  h.setup.mockInput.pressKey('q');
  await h.marker('htop_returned');
});

test('Tmux: real attach, input, detach and reattach', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  const socket = `wash-${process.pid}-${h.fixture.port}`;

  await h.enter(`tmux -f /dev/null -L ${socket} new-session -s wash 'bash --noprofile --norc'`);
  await h.until((s) => s.text.includes('[wash]'), 'Tmux status bar');
  await h.marker('inside_tmux');
  await h.snapshot('tmux');
  h.setup.mockInput.pressKey('b', { ctrl: true }); h.setup.mockInput.pressKey('d');
  await h.until((s) => s.text.includes('detached'), 'Tmux detach');
  await h.enter(`tmux -L ${socket} attach -t wash`);
  await h.until((s) => s.text.includes('__WASH_inside_tmux__'), 'Tmux retained terminal');
  h.setup.mockInput.pressKey('b', { ctrl: true }); h.setup.mockInput.pressKey('d');
  await h.until((s) => s.text.includes('detached'));
  await h.enter(`tmux -L ${socket} kill-server`);
  await h.marker('tmux_returned');
});

test('terminal-generated cursor replies and application mouse reporting reach the child', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  await writeFile(join(h.fixture.directory, 'probe.py'), `import os,termios,tty,select
saved=termios.tcgetattr(0)
tty.setraw(0)
try:
 os.write(1,b'\\x1b[3;4H\\x1b[6n')
 reply=os.read(0,64) if select.select([0],[],[],3)[0] else b''
 os.write(1,b'\\r\\n__DSR_'+reply.hex().encode()+b'__\\r\\n')
 os.write(1,b'\\x1b[?1000h\\x1b[?1006hMOUSE_READY\\r\\n')
 mouse=os.read(0,64) if select.select([0],[],[],3)[0] else b''
 os.write(1,b'\\x1b[?1000l\\x1b[?1006l\\r\\n__MOUSE_'+mouse.hex().encode()+b'__\\r\\n')
finally: termios.tcsetattr(0,termios.TCSANOW,saved)
`);
  await h.enter('python3 probe.py');
  await h.until((s) => s.text.includes('MOUSE_READY'), 'mouse probe');
  assert.ok(h.app.terminal.screen().text.includes('__DSR_1b5b333b3452__'), 'DSR reply is ESC[3;4R');
  await h.setup.mockMouse.click(5, 5);
  await h.until((s) => /__MOUSE_1b5b3c30/.test(s.text), 'SGR mouse input');
  await h.marker('probe_returned');
});

test('bounded output under a paused IPC consumer recovers and accepts Ctrl+C', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  const rss = async () => Number((await readFile(`/proc/${h.client.process.pid}/status`, 'utf8')).match(/VmRSS:\s+(\d+)/)[1]);
  const before = await rss();
  h.client.process.stdout.pause();
  await h.enter(`python3 -u -c 'import os; b=b"x"*8192; exec("while True: os.write(1,b)")'`);
  await delay(500);
  const growthKiB = (await rss()) - before;
  assert.ok(growthKiB < 12 * 1024, `engine RSS grew ${growthKiB} KiB under blocked output`);
  h.client.process.stdout.resume();
  h.setup.mockInput.pressCtrlC();
  await h.marker('pressure_recovered');
  t.diagnostic(`Engine RSS growth while output paused: ${growthKiB} KiB`);
});

test('first-use host confirmation is visible and a changed key is refused', async (t) => {
  const h = await harness(t, async (connection, fixture) => {
    const config = await readFile(connection.config, 'utf8');
    await writeFile(connection.config, config.replace('StrictHostKeyChecking yes', 'StrictHostKeyChecking ask'));
    await writeFile(join(fixture.directory, 'known_hosts'), '');
    return connection;
  });
  await h.until((s) => s.text.includes('Are you sure you want to continue connecting'), 'OpenSSH first-use confirmation');
  await h.enter('yes');
  await h.until((s) => s.text.includes('WASH_TEST>'), 'host trusted only after explicit answer');
  const known = await readFile(join(h.fixture.directory, 'known_hosts'), 'utf8');
  const differentKey = (await readFile(join(h.fixture.directory, 'client.pub'), 'utf8')).trim();
  await writeFile(join(h.fixture.directory, 'known_hosts'), known.replace(/ssh-ed25519 \S+/, differentKey.split(' ').slice(0, 2).join(' ')));
  await h.app.connect(h.fixture.connection);
  await h.until(() => h.app.bridge.status.state === 'exited', 'changed host key exit');
  assert.match(h.app.terminal.screen().text, /REMOTE HOST IDENTIFICATION HAS CHANGED/);
  assert.match(h.app.bridge.status.message, /code 255/);
});

test('leader quit is scoped to the app and graceful shutdown reaps OpenSSH', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  const engine = h.client.process.pid;
  const children = (await readFile(`/proc/${engine}/task/${engine}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean);
  assert.equal(children.length, 1);
  h.setup.mockInput.pressKey(' ', { ctrl: true });
  h.setup.mockInput.pressKey('q');
  await h.until(() => h.quit(), 'leader quit callback');
  await h.app.dispose();
  await h.client.shutdown();
  for (const pid of children) assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
});

test('reconnect resets terminal modes left by a previous session', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  await h.enter("printf '\\033[?1049h\\033[2J\\033[HOLD_ALTERNATE_SCREEN'");
  await h.until((s) => s.text.startsWith('OLD_ALTERNATE_SCREEN'));
  await h.app.connect(h.fixture.connection);
  await h.until((s) => s.text.includes('WASH_TEST>'), 'reconnected shell');
  assert.ok(!h.app.terminal.screen().text.includes('OLD_ALTERNATE_SCREEN'));
  await h.marker('reconnect_modes_reset');
});

test('an engine crash marks the terminal failed and PTY closure stops OpenSSH', async (t) => {
  const h = await harness(t);
  await h.until((s) => s.text.includes('WASH_TEST>'));
  const pid = h.client.process.pid;
  const children = (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean);
  assert.equal(children.length, 1);
  h.client.process.kill('SIGKILL');
  await h.until(() => h.app.bridge.status.state === 'failed', 'failed engine state');
  assert.equal(h.app.bridge.session, undefined);
  await h.until(() => children.every((child) => {
    try { process.kill(Number(child), 0); return false; }
    catch (error) { return error.code === 'ESRCH'; }
  }), 'SSH process stopped after engine crash');
});
