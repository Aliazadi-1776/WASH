import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, rm, symlink, chmod, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;

test('Linux app launches its own native executable, preserving args and AppImage lifetime', { skip: process.platform !== 'linux' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "wash native ' test "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = join(directory, 'bundle'), commands = join(directory, 'commands');
  for (const path of ['bin','lib','target/debug','target/release']) await mkdir(join(bundle,path), {recursive:true});
  await mkdir(commands);
  await symlink('/usr/bin/dirname', join(commands,'dirname'));
  await copyFile(join(root,'bin/wash-app'), join(bundle,'bin/wash-app'));
  const capture = join(directory,'capture.mjs');
  await writeFile(capture,'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const stub = `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(capture)} "$@"\n`;
  await writeFile(join(bundle,'bin/wash-ssh'),stub,{mode:0o755});
  await writeFile(join(bundle,'lib/wash-window'),stub,{mode:0o755});
  // Even an installed terminal must never become a fallback for the app.
  await writeFile(join(commands,'ptyxis'),'#!/bin/sh\necho WRONG_TERMINAL_HOST\n',{mode:0o755});
  const args=['--ssh','user@some host','; touch /tmp/wash-should-not-exist','$(id)','سرور'];
  const env={...process.env,PATH:commands};
  const launch=(forwarded=args,executable=join(bundle,'bin/wash-app'),extra={})=>JSON.parse(execFileSync(executable,forwarded,{env:{...env,...extra},encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  await t.test('bundle starts WASH directly; user args stay literal',()=>{
    assert.deepEqual(launch(),['--root',bundle,'--',...args]);
    assert.deepEqual(launch(args,undefined,{WASH_TERMINAL:'touch /tmp/ignored'}),['--root',bundle,'--',...args]);
  });
  await t.test('source builds resolve debug or release native binaries',async()=>{
    await rm(join(bundle,'lib/wash-window'));
    await writeFile(join(bundle,'target/debug/wash-window'),stub,{mode:0o755});
    assert.deepEqual(launch(),['--root',bundle,'--',...args]);
    await rm(join(bundle,'target/debug/wash-window'));
    await writeFile(join(bundle,'target/release/wash-window'),stub,{mode:0o755});
    assert.deepEqual(launch(),['--root',bundle,'--',...args]);
  });
  await t.test('missing app is actionable and never opens Terminal',async()=>{
    await rm(join(bundle,'target/release/wash-window'));
    assert.throws(()=>launch(),error=>error.status===1&&/desktop executable is missing/u.test(error.stderr));
  });
  await t.test('CLI help/version work headlessly without GUI libraries',()=>{
    assert.deepEqual(launch(['--version']),['--version']);
    assert.deepEqual(launch(['--help']),['--help']);
  });
  await t.test('AppImage desktop dispatch enters the same native app',async()=>{
    const appdir=join(directory,'AppDir');
    await mkdir(join(appdir,'usr/lib'),{recursive:true});
    await symlink(bundle,join(appdir,'usr/lib/wash'));
    await copyFile(join(root,'packaging/linux/AppRun'),join(appdir,'AppRun'));
    await chmod(join(appdir,'AppRun'),0o755);
    await writeFile(join(bundle,'lib/wash-window'),stub,{mode:0o755});
    const result=launch(args,join(appdir,'AppRun'),{APPDIR:appdir});
    assert.equal(result[0],'--root'); assert.equal(await realpath(result[1]),bundle);
    assert.deepEqual(result.slice(2),['--',...args]);
    assert.deepEqual(launch(['--app',...args],join(appdir,'AppRun'),{APPDIR:appdir}),result);
    assert.deepEqual(launch(['--help'],join(appdir,'AppRun'),{APPDIR:appdir}),['--help']);
  });
});
