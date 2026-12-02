import { mkdtemp, mkdir, readFile, writeFile, chmod, rm, readdir, access } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const tools = process.env.WASH_TEST_TOOL_ROOT ?? join(root, 'tools/test-tools/root');
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;

export async function sshFixture({sftp=false}={}) {
  const directory = await mkdtemp(join(process.env.WASH_TEST_ROOT ?? homedir(), '.wash-test-'));
  await chmod(directory, 0o700);
  await mkdir(join(directory, 'home'), { mode: 0o700 });
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(directory, 'host')]);
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(directory, 'client')]);
  const allocator = createServer();
  await new Promise((resolve, reject) => allocator.listen(0, '127.0.0.1', resolve).once('error', reject));
  const { port } = allocator.address();
  await new Promise((resolve) => allocator.close(resolve));
  const shell = join(directory, 'shell.sh');
  await writeFile(shell, `#!/bin/sh
export HOME=${quote(join(directory, 'home'))}
export XDG_CONFIG_HOME="$HOME/.config"
export XDG_DATA_HOME="$HOME/.local/share"
export XDG_STATE_HOME="$HOME/.local/state"
export XDG_CACHE_HOME="$HOME/.cache"
export TMUX_TMPDIR="$HOME"
export PATH=${quote(join(tools, 'usr/bin'))}:"$PATH"
export LD_LIBRARY_PATH=${quote(join(tools, 'usr/lib/x86_64-linux-gnu'))}
export VIMRUNTIME=${quote(join(tools, 'usr/share/nvim/runtime'))}
export PS1='WASH_TEST> '
export HISTFILE=/dev/null
export LC_ALL=C.UTF-8
cd ${quote(directory)}
exec /bin/bash --noprofile --norc -i
`, { mode: 0o700 });
  const pub = (await readFile(join(directory, 'client.pub'), 'utf8')).trim();
  await writeFile(join(directory, 'authorized_keys'), `command="${shell}",no-agent-forwarding,no-port-forwarding,no-X11-forwarding ${pub}\n`, { mode: 0o600 });
  const host = (await readFile(join(directory, 'host.pub'), 'utf8')).trim();
  await writeFile(join(directory, 'known_hosts'), `[127.0.0.1]:${port} ${host}\n`, { mode: 0o600 });
  const user = userInfo().username;
  const config = join(directory, 'sshd_config');
  const splitSshd = await access(join(tools, 'usr/lib/openssh/sshd-session')).then(() => true, () => false);
  await writeFile(config, `ListenAddress 127.0.0.1
Port ${port}
HostKey ${directory}/host
PidFile ${directory}/sshd.pid
AuthorizedKeysFile ${directory}/authorized_keys
${splitSshd ? `SshdSessionPath ${tools}/usr/lib/openssh/sshd-session\nSshdAuthPath ${tools}/usr/lib/openssh/sshd-auth` : ''}
UsePAM no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
StrictModes yes
AllowUsers ${user}
LogLevel ERROR
PrintMotd no
PrintLastLog no
Subsystem sftp internal-sftp
`, { mode: 0o600 });
  const clientConfig = join(directory, 'ssh_config');
  await writeFile(clientConfig, `Host wash-test
  HostName 127.0.0.1
  Port ${port}
  User ${user}
  IdentityFile ${directory}/client
  IdentitiesOnly yes
  UserKnownHostsFile ${directory}/known_hosts
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking yes
  ConnectTimeout 3
  ControlMaster no
  LogLevel ERROR
`, { mode: 0o600 });
  if(sftp){
    const key=join(directory,'sftp-client');execFileSync('ssh-keygen',['-q','-t','ed25519','-N','','-f',key]);
    const publicKey=(await readFile(key+'.pub','utf8')).trim();
    const authorized=await readFile(join(directory,'authorized_keys'),'utf8');await writeFile(join(directory,'authorized_keys'),authorized+`no-agent-forwarding,no-port-forwarding,no-X11-forwarding ${publicKey}\n`,{mode:0o600});
    const source=await readFile(clientConfig,'utf8');await writeFile(clientConfig,source+source.replace('Host wash-test','Host wash-sftp').replace(`IdentityFile ${directory}/client`,`IdentityFile ${key}`));
  }
  let serverLog = '';
  const server = spawn(process.env.WASH_TEST_SSHD ?? join(tools, 'usr/sbin/sshd'), ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] });
  server.stderr.on('data', (bytes) => { serverLog = (serverLog + bytes.toString()).slice(-8192); });
  let startupError;
  server.on('error', (error) => { startupError = error; });
  try {
    for (let n = 0; n < 100; n++) {
      if (startupError || server.exitCode !== null) throw new Error(`Test sshd failed: ${startupError?.message ?? serverLog}`);
      const ready = await new Promise((resolve) => {
        const socket = connect({ host: '127.0.0.1', port });
        socket.once('connect', () => { socket.destroy(); resolve(true); });
        socket.once('error', () => resolve(false));
      });
      if (ready) break;
      if (n === 99) throw new Error(`Test sshd did not start: ${serverLog}`);
      await delay(20);
    }
  } catch (error) { server.kill(); await rm(directory, { recursive: true, force: true }); throw error; }
  return {
    directory, port, user, server,
    connection: { target: 'wash-test', config: clientConfig },
    log: () => serverLog,
    async close() {
      const sockets = join(directory, 'home', `tmux-${process.getuid()}`);
      for (const name of await readdir(sockets).catch(() => [])) {
        try { execFileSync('tmux', ['-S', join(sockets, name), 'kill-server'], { stdio: 'ignore', timeout: 2000 }); }
        catch { /* The socket can already have stopped. */ }
      }
      server.kill('SIGTERM');
      if (server.exitCode === null) await new Promise((resolve) => server.once('close', resolve));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export const enginePath = process.env.WASH_ENGINE ?? resolve(root, 'target/debug/wash-engine');
