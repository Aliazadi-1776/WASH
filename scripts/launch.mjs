#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`WASH ${version}\n`);
} else if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(`WASH — Your servers. One terminal.

Usage: wash-ssh [options] [SSH alias or user@host]

  -p, --port NUMBER       SSH port
  -l, --user NAME         Remote username
  -i, --identity PATH     Private-key path (OpenSSH reads the key)
  -F, --config PATH       SSH client configuration
  --layout MODE          single, right, down, or grid
  -v, --version          Show version
  -h, --help             Show help

Use Connect, New tab, Split, Copy, Paste, Reconnect, Help and Quit.
In a connection form, Saved servers / F4 connects a saved profile in that pane.
Ctrl+Space, release, then T opens a WASH tab; 1..9 switches tabs.
F12 is an alternative prefix (use it on Windows); F12 twice sends F12 remotely.
Double-click a pane header, or Ctrl+Space then Z, to zoom / restore.
Ctrl+Space, then D connects another server beside this one.
Ctrl+Space, then S toggles servers; P searches commands; C / V copies / pastes; H shows help.
Host terminals may consume Ctrl+Shift shortcuts. Alt+Arrow focuses panes.
Select text to copy. Middle click pastes. Right click opens a menu.
Ctrl+Space twice sends NUL. Ctrl+C/D/Z/W go to the remote terminal.
Requires Node >=26.4, OpenSSH, and a built Rust engine.
`);
} else {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 26 || (major === 26 && minor < 4)) {
    process.stderr.write(`wash: Node >=26.4 is required; found ${process.versions.node}. Run python3 scripts/bootstrap-node.py or use a supported Node runtime.\n`);
    process.exitCode = 1;
  } else {
    const main = fileURLToPath(new URL('../packages/tui/dist/main.js', import.meta.url));
    // Replace the launcher so signals and exit status belong to the TUI process.
    if (process.platform === 'win32') {
      // execve is POSIX-only. Keep the console handles and let the TUI own input.
      const child = spawn(process.execPath, ['--experimental-ffi', main, ...args], { stdio: 'inherit' });
      child.once('error', (error) => { process.stderr.write(`wash: ${error.message}\n`); process.exitCode = 1; });
      child.once('exit', (code) => { process.exitCode = code ?? 1; });
      // Windows delivers Ctrl+C to both attached processes. Only the TUI handles it.
      process.on('SIGINT', () => {});
    } else {
      process.execve(process.execPath, [process.execPath, '--experimental-ffi', main, ...args], process.env);
    }
  }
}
