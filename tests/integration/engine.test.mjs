import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { EngineClient } from '../../packages/tui/dist/ipc/client.js';
import { encodeFrame, Kind } from '../../packages/tui/dist/ipc/framing.js';
import { sshFixture, enginePath } from './ssh-fixture.mjs';

async function engine(t, options) {
  const client = new EngineClient(enginePath, options);
  t.after(() => client.shutdown());
  await client.hello();
  return client;
}

async function until(predicate, label) {
  for (let n = 0; n < 200; n++) {
    if (predicate()) return;
    await delay(15);
  }
  throw new Error(`Timed out: ${label}`);
}

function sink() {
  let text = ''; let exit;
  return {
    created() {},
    data(bytes) { text = (text + Buffer.from(bytes).toString()).slice(-8192); },
    event(event) { if (event.type === 'exit') exit = event; },
    text: () => text,
    exit: () => exit,
  };
}

test('missing OpenSSH produces actionable guidance', async (t) => {
  const client = await engine(t, { env: { ...process.env, WASH_SSH: '/nonexistent/wash-test-ssh' } });
  await assert.rejects(client.create({ target: 'host', cols: 80, rows: 24 }, sink()), /Install openssh-client/);
});

test('explicit host, port, user and identity authenticate via a real PTY', async (t) => {
  const fixture = await sshFixture(); t.after(() => fixture.close());
  const client = await engine(t);
  const config = join(fixture.directory, 'explicit_config');
  const source = await readFile(fixture.connection.config, 'utf8');
  await writeFile(config, source.replace('Host wash-test', 'Host 127.0.0.1').replace(/^  (Port|User|IdentityFile) .+\n/gm, ''));
  const io = sink();
  const session = await client.create({ target: '127.0.0.1', port: fixture.port, user: fixture.user, identity: join(fixture.directory, 'client'), config, cols: 80, rows: 24 }, io);
  await until(() => io.text().includes('WASH_TEST>'), 'explicit connection');
  client.input(session, Buffer.from('exit 7\r'));
  await until(() => io.exit(), 'exit status');
  assert.equal(io.exit().code, 7);
});

test('four engine PTYs remain isolated when one closes; stdin EOF reaps the rest', async (t) => {
  const fixture = await sshFixture(); t.after(() => fixture.close());
  const client = await engine(t);
  const sessions = [];
  for (let n = 0; n < 4; n++) {
    const io = sink();
    const session = await client.create({ ...fixture.connection, cols: 80, rows: 24 }, io);
    await until(() => io.text().includes('WASH_TEST>'), `session ${n}`);
    sessions.push({ session, io });
  }
  const pid = client.process.pid;
  const children = (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8')).trim().split(/\s+/).filter(Boolean);
  assert.equal(children.length, 4);
  await client.close(sessions[0].session);
  for (const { session, io } of sessions.slice(1)) {
    client.input(session, Buffer.from(`printf '__ISOLATED_%s__\\n' '${session}'\r`));
    await until(() => io.text().includes(`__ISOLATED_${session}__`), 'surviving session output');
    assert.equal(io.exit(), undefined);
  }
  client.process.stdin.end();
  await new Promise((resolve) => client.process.once('close', resolve));
  for (const child of children) assert.throws(() => process.kill(Number(child), 0), { code: 'ESRCH' });
});

test('oversized frame is rejected and the engine exits instead of allocating it', async (t) => {
  const client = await engine(t);
  const header = encodeFrame(Kind.control, 99, Buffer.alloc(0));
  header.writeUInt32BE(0xffff_ffff, 12);
  client.process.stdin.write(header);
  await new Promise((resolve) => client.process.once('close', resolve));
  assert.equal(client.process.exitCode, 1);
});
