import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {enginePath,root} from './ssh-fixture.mjs';

test('OpenSSH password prompt keeps typed secret off screen, argv and saved configuration',{timeout:15000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'wash-password-')),password=randomBytes(24).toString('hex');
 const server=spawn(process.env.WASH_TEST_PYTHON??join(root,'tools/password-tests/bin/python'),[join(root,'tests/integration/password-server.py')],{stdio:['pipe','pipe','pipe']});
 const ready=new Promise((resolve,reject)=>{let text='';server.stdout.on('data',data=>{text+=data;const i=text.indexOf('\n');if(i>=0){try{resolve(JSON.parse(text.slice(0,i)));}catch(error){reject(error);}}});server.once('error',reject);server.once('exit',()=>reject(new Error('Password test peer did not start; bootstrap the test-only Python environment.')));});
 t.after(async()=>{server.kill('SIGTERM');await rm(directory,{recursive:true,force:true});});
 server.stdin.end(JSON.stringify({password})+'\n');const {port,publicKey}=await ready;
 const known=join(directory,'known_hosts'),config=join(directory,'ssh_config');await writeFile(known,`[127.0.0.1]:${port} ${publicKey}\n`,{mode:0o600});
 await writeFile(config,`Host password-fixture\n HostName 127.0.0.1\n Port ${port}\n User wash-test\n UserKnownHostsFile ${known}\n GlobalKnownHostsFile /dev/null\n StrictHostKeyChecking yes\n NumberOfPasswordPrompts 1\n LogLevel ERROR\n`,{mode:0o600});
 const client=new EngineClient(enginePath,{env:{...process.env,WASH_CONFIG_DIR:join(directory,'wash')}});await client.hello();
 const ui=await createTestRenderer({width:110,height:30,kittyKeyboard:true,exitOnCtrlC:false}),clipboard={maxWriteBytes:1048576,async read(){return {status:'empty'};},async writeText(){return {status:'written'};},async dispose(){}};
 const app=new WashApp(ui.renderer,client,()=>{},{},clipboard);t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();});
 async function until(predicate){for(let i=0;i<400;i++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Password-auth state timed out.');}
 const connection={target:'password-fixture',config,auth:'password'};await app.connect(connection);await until(()=>app.terminal.screen().text.includes('password:'));
 await ui.mockInput.typeText(password);ui.mockInput.pressEnter();await until(()=>app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));
 assert.ok(!app.terminal.screen().text.includes(password));await ui.mockInput.typeText('ping');ui.mockInput.pressEnter();await until(()=>app.terminal.screen().text.includes('__PASSWORD_CHANNEL_PONG__'));
 const proc=await readFile(`/proc/${client.process.pid}/cmdline`,'utf8');assert.ok(!proc.includes(password));
 const children=(await readFile(`/proc/${client.process.pid}/task/${client.process.pid}/children`,'utf8')).trim().split(/\s+/u);assert.ok(children.length>0);for(const pid of children){assert.ok(!(await readFile(`/proc/${pid}/cmdline`,'utf8')).includes(password));}
 await client.saveProfile({...connection,id:'password-fixture',name:'Password fixture',group:'',favorite:false});const stored=await readFile(join(directory,'wash/config.toml'),'utf8');assert.ok(!stored.includes(password));assert.ok(stored.includes('auth = "password"'));
});
