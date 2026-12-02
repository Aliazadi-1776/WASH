// Optional per-user app/CLI integration. The terminal application runs without it.
import { mkdir, readFile, writeFile, copyFile, rm, access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  prefix: { type: 'string' }, 'desktop-dir': { type: 'string' },
  appimage: { type: 'string' },
  'no-desktop': { type: 'boolean' }, uninstall: { type: 'boolean' }, path: { type: 'boolean' },
} });
const windows = process.platform === 'win32';
if (!windows && process.platform !== 'linux') throw new Error('The app installer supports Linux and Windows. The CLI can be run separately.');
if (values.appimage && (windows || values['no-desktop'])) throw new Error('AppImage integration requires a Linux desktop entry.');
const appimage = values.appimage ? resolve(values.appimage) : undefined;
if (appimage) await access(appimage);
const prefix = resolve(values.prefix ?? (windows
  ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'Programs/WASH')
  : join(homedir(), '.local')));
const manifestPath = join(prefix, 'share/wash/install.json');
const digest = data => createHash('sha256').update(data).digest('hex');
const powershell = (script, extra = {}) => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${script}`], {
    env: { ...process.env, ...extra }, encoding: 'utf8',
  });
  if (result.error || result.status !== 0) throw new Error(result.error?.message ?? result.stderr.trim());
  return result.stdout.trim();
};
const updatePath = remove => powershell(`
  $p=[Environment]::GetEnvironmentVariable('Path','User');
  $entries=@($p -split ';' | Where-Object { $_ });
  $target=$env:WASH_INSTALL_BIN;
  $exists=@($entries | Where-Object { $_.TrimEnd('\\') -ieq $target.TrimEnd('\\') }).Count -gt 0;
  if ($env:WASH_INSTALL_REMOVE -eq '1') {
    if ($exists) { [Environment]::SetEnvironmentVariable('Path',(($entries | Where-Object { $_.TrimEnd('\\') -ine $target.TrimEnd('\\') }) -join ';'),'User') }
  } elseif (-not $exists) {
    [Environment]::SetEnvironmentVariable('Path',(($entries + $target) -join ';'),'User'); Write-Output 'added';
  }
`, { WASH_INSTALL_BIN: join(prefix, 'bin'), WASH_INSTALL_REMOVE: remove ? '1' : '0' });

if (values.uninstall) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // Remove only files this installer wrote and which have not been changed.
  for (const entry of manifest.files) {
    const data = await readFile(entry.path).catch(() => undefined);
    if (data && digest(data) === entry.sha256) await rm(entry.path);
    else if (data) process.stderr.write(`Kept modified file: ${entry.path}\n`);
  }
  if (windows && manifest.addedPath) updatePath(true);
  await rm(manifestPath);
  console.log('Removed WASH app integration. Source, profiles and passwords are retained.');
} else {
  const files = [];
  const record = async path => files.push({ path, sha256: digest(await readFile(path)) });
  const put = async (path, contents, mode) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents, { mode });
    await record(path);
  };
  const copy = async (from, to) => {
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
    await record(to);
  };
  const previous = await readFile(manifestPath, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (windows) {
    const wrapper = join(prefix, 'bin/wash-ssh.cmd');
    await put(wrapper, `@echo off\r\ncall "${join(root, 'bin/wash-ssh.cmd')}" %*\r\nexit /b %errorlevel%\r\n`);
    await put(join(prefix, 'bin/wash-app.cmd'), `@echo off\r\ncall "${join(root, 'bin/wash-app.cmd')}" %*\r\nexit /b %errorlevel%\r\n`);
    const icon = join(prefix, 'share/wash/wash.ico');
    await copy(join(root, 'assets/wash.ico'), icon);
    if (!values['no-desktop']) {
      const appExe = await (async () => {
        for (const file of ['bin/wash-app.exe', 'target/debug/wash-app.exe', 'target/release/wash-app.exe']) {
          const path = join(root, file);
          if (await access(path).then(() => true, () => false)) return path;
        }
        throw new Error('Build WASH first: npm run build');
      })();
      const menu = resolve(values['desktop-dir'] ?? join(process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'), 'Microsoft/Windows/Start Menu/Programs'));
      await mkdir(menu, { recursive: true });
      const shortcut = join(menu, 'WASH.lnk');
      powershell(`
        $s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:WASH_INSTALL_SHORTCUT);
        $s.TargetPath=$env:WASH_INSTALL_APP;
        $s.WorkingDirectory=$env:USERPROFILE;
        $s.IconLocation=$env:WASH_INSTALL_ICON;
        $s.Description='WASH — Your servers. One terminal.';
        $s.Save();
      `, { WASH_INSTALL_SHORTCUT: shortcut, WASH_INSTALL_APP: appExe, WASH_INSTALL_ICON: icon });
      const errorFile = join(menu, `.wash-identity-${randomUUID()}.json`);
      const identity = spawnSync(appExe, ['--set-shortcut-id', shortcut, errorFile], { encoding: 'utf8' });
      const details = await readFile(errorFile, 'utf8').catch(() => '');
      await rm(errorFile, { force: true });
      if (identity.error || identity.status !== 0) throw new Error(`Could not register the WASH shortcut application identity: ${identity.error?.message || details || identity.stderr?.trim() || `exit code ${identity.status} (0x${(identity.status >>> 0).toString(16)})`}`);
      await record(shortcut);
    }
  } else {
    const quoteShell = value => `'${value.replaceAll("'", "'\\''")}'`;
    const wrapper = join(prefix, 'bin/wash-ssh');
    const appWrapper = join(prefix, 'bin/wash-app');
    if (!appimage) {
      await put(wrapper, `#!/bin/sh\nexec ${quoteShell(join(root, 'bin/wash-ssh'))} "$@"\n`, 0o755);
      await put(appWrapper, `#!/bin/sh\nexec ${quoteShell(join(root, 'bin/wash-app'))} "$@"\n`, 0o755);
    }
    if (!values['no-desktop']) {
      for (const size of [32, 48, 64, 128, 256, 512]) {
        await copy(join(root, `assets/wash-${size}.png`), join(prefix, `share/icons/hicolor/${size}x${size}/apps/wash-ssh.png`));
      }
      const icon = join(prefix, 'share/icons/hicolor/scalable/apps/wash-ssh.svg');
      await copy(join(root, 'assets/wash.svg'), icon);
      const desktopQuote = value => `"${value.replace(/[\\"`$]/gu, char => `\\${char}`).replaceAll('%', '%%')}"`;
      const desktopDir = resolve(values['desktop-dir'] ?? join(prefix, 'share/applications'));
      const appCommand = appimage ? `${desktopQuote(appimage)} --app` : desktopQuote(appWrapper);
      await put(join(desktopDir, 'io.github.aliazadi1776.Wash.desktop'), `[Desktop Entry]\nVersion=1.0\nType=Application\nName=WASH\nGenericName=SSH Workspace\nComment=Your servers. One terminal.\nExec=${appCommand}\nIcon=${icon}\nTerminal=false\nStartupWMClass=io.github.aliazadi1776.Wash\nStartupNotify=false\nCategories=Network;RemoteAccess;\nKeywords=SSH;servers;terminal;split;workspace;\n`);
      // Optional desktop caches; no root privileges or service changes.
      spawnSync('update-desktop-database', [desktopDir], { stdio: 'ignore' });
      spawnSync('gtk-update-icon-cache', ['-f', '-t', join(prefix, 'share/icons/hicolor')], { stdio: 'ignore' });
    }
  }
  const addedPath = windows && values.path ? updatePath(false) === 'added' : false;
  await mkdir(dirname(manifestPath), { recursive: true });
  // Retain records from earlier installs so --no-desktop upgrades remain uninstallable.
  const written = new Set(files.map(entry => entry.path));
  for (const entry of previous?.files ?? []) if (!written.has(entry.path)) files.push(entry);
  await writeFile(manifestPath, JSON.stringify({ source: appimage ?? root, files, addedPath: addedPath || previous?.addedPath || false }, null, 2));
  console.log(appimage
    ? `Installed WASH AppImage menu entry and pixel icon in ${prefix}.\nKeep ${appimage} in place. Open WASH from your app menu.`
    : `Installed WASH${values['no-desktop'] ? ' CLI' : ' app and CLI'} in ${prefix}.\nKeep the source/bundle directory in place. Run wash-ssh from a new terminal, or open WASH from your app menu.`);
}
