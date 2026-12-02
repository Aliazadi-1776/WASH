import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {connectionOf} from '../../packages/tui/dist/ui/library.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const engine=join(root,'target/debug/wash-engine.exe');
async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'wash windows vault ')),password=`  café ${randomBytes(16).toString('hex')}  `;
 const peer=spawn(process.env.WASH_TEST_PYTHON??'python',[join(root,'tests/integration/password-server.py')],{stdio:['pipe','pipe','pipe']});
 let attempts=0,log='';peer.stderr.on('data',bytes=>{log=(log+bytes).slice(-4096);});
 t.after(()=>peer.kill());
 const ready=new Promise((resolve,reject)=>{let data='';peer.stdout.on('data',bytes=>{data+=bytes;let i;while((i=data.indexOf('\n'))>=0){const line=data.slice(0,i);data=data.slice(i+1);try{const item=JSON.parse(line);if(item.port)resolve(item);if(item.authAttempt)attempts++;}catch{reject(new Error('Invalid loopback response'));}}});peer.once('error',reject);peer.once('exit',()=>reject(new Error(log)));});
 peer.stdin.end(JSON.stringify({password,reportAttempts:true})+'\n');const {port,publicKey}=await ready;
 const known=join(directory,'known_hosts'),config=join(directory,'ssh_config'),path=value=>value.replaceAll('\\','/');
 await writeFile(known,`[127.0.0.1]:${port} ${publicKey}\n`);
 const source=`Host windows-vault-test\n HostName 127.0.0.1\n Port ${port}\n User wash-test\n UserKnownHostsFile "${path(known)}"\n GlobalKnownHostsFile none\n StrictHostKeyChecking yes\n NumberOfPasswordPrompts 3\n LogLevel ERROR\n ConnectTimeout 5\n`;
 await writeFile(config,source);
 const env={...process.env,WASH_CONFIG_DIR:join(directory,'wash')},id=`test-${randomBytes(16).toString('hex')}`;
 const profile={id,name:'Windows saved server',target:'windows-vault-test',config,auth:'password',favorite:false,group:''};
 const clients=[];
 async function harness(){
  const client=new EngineClient(engine,{env});clients.push(client);await client.hello();
  const ui=await createTestRenderer({width:110,height:32,kittyKeyboard:true,exitOnCtrlC:false});
  const app=new WashApp(ui.renderer,client,()=>{});t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();});
  const node=id=>ui.renderer.root.findDescendantById(id);
  async function until(predicate,label='Windows saved login'){for(let n=0;n<600;n++){await ui.renderOnce();if(predicate())return;await delay(20);}throw new Error(`${label}\n${app.terminal.screen().text}\n${log}`);}
  return {client,ui,app,node,until};
 }
 // Always remove only this test's randomly named vault entry, even on failure.
 t.after(async()=>{const cleanup=new EngineClient(engine,{env});try{await cleanup.hello();for(const p of (await cleanup.getConfig()).profiles)await cleanup.deleteProfile(p.id);}finally{await cleanup.shutdown();await rm(directory,{recursive:true,force:true});}});
 return {directory,password,known,config,source,profile,harness,attempts:()=>attempts};
}
const options={skip:process.platform!=='win32',timeout:60000};
test('Windows Credential Manager: save in UI, double-click automatic login, restart and independent saved-server split',options,async t=>{
 const f=await fixture(t),h=await f.harness();await h.app.initialize();h.app.library.add(f.profile);await h.ui.flush();
 const field=h.node('profile-password');field.focus();await h.ui.mockInput.pasteBracketedText(f.password);await h.ui.flush();assert.ok(!h.ui.captureCharFrame().includes(f.password));assert.equal(field.getSelectedText(),'');
 h.ui.mockInput.pressEnter();await h.until(()=>!h.node('profile-editor').visible);assert.equal(field.secret(),'');
 const config=await h.client.getConfig(),saved=config.profiles[0];assert.equal(saved.credential,saved.id);
 const stored=await readFile(join(f.directory,'wash/config.toml'),'utf8');assert.ok(!stored.includes(f.password));assert.ok(!JSON.stringify(config).includes(f.password));
 const list=h.node('server-list');await h.ui.mockMouse.click(list.x+2,list.y);await h.ui.mockMouse.click(list.x+2,list.y);
 await h.until(()=>h.app.terminal.focused&&h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));
 assert.ok(!h.app.terminal.screen().text.includes(f.password));
 const processList=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','Get-CimInstance Win32_Process | Where-Object { $_.Name -in @("ssh.exe","wash-engine.exe") } | Select-Object -ExpandProperty CommandLine'],{encoding:'utf8'});assert.ok(!processList.includes(f.password));
 await h.app.dispose();await h.client.shutdown();
 const restarted=await f.harness();await restarted.app.initialize();await restarted.ui.flush();const row=restarted.node('server-list');await restarted.ui.mockMouse.click(row.x+2,row.y);await restarted.ui.mockMouse.click(row.x+2,row.y);await restarted.until(()=>restarted.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));
 const first=restarted.app.activePaneId,session=restarted.app.bridge.session;
 await restarted.app.split('vertical',null);restarted.ui.mockInput.pressKey('F4');await restarted.until(()=>restarted.node('command-search').focused);restarted.ui.mockInput.pressEnter();await restarted.until(()=>restarted.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));
 assert.equal(restarted.app.paneCount,2);assert.equal(restarted.app.tabCount,1);assert.notEqual(restarted.app.bridge.session,session);assert.equal(f.attempts(),3);
 restarted.app.focusPane(first);await restarted.ui.mockInput.typeText('ping');restarted.ui.mockInput.pressEnter();await restarted.until(()=>restarted.app.terminal.screen().text.includes('__PASSWORD_CHANNEL_PONG__'));
});
test('Windows saved password: wrong secret tried once, endpoint changes and copies cannot reuse credentials',options,async t=>{
 const f=await fixture(t),h=await f.harness();const saved=(await h.client.saveProfile(f.profile,'wrong test secret')).profiles[0];
 await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('Permission denied'));assert.equal(f.attempts(),1);
 await assert.rejects(h.client.create({...connectionOf(saved),target:'different-host',cols:80,rows:24},{created(){},data(){},event(){}}),/different connection settings/);
 const copy=(await h.client.saveProfile({...saved,id:`${saved.id}-copy`})).profiles.find(p=>p.id.endsWith('-copy'));assert.equal(copy.credential,undefined);
 const updated=(await h.client.saveProfile({...saved,target:'different-host'})).profiles.find(p=>p.id===saved.id);assert.equal(updated.credential,undefined);
});
test('Windows first-use host key remains manual; forget removes saved password and restores hidden interactive login',options,async t=>{
 const f=await fixture(t),h=await f.harness();const saved=(await h.client.saveProfile(f.profile,f.password)).profiles[0];
 await writeFile(f.known,'');await writeFile(f.config,f.source.replace('StrictHostKeyChecking yes','StrictHostKeyChecking ask'));
 await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('yes/no'));assert.equal(f.attempts(),0);
 await h.ui.mockInput.typeText('no');h.ui.mockInput.pressEnter();await h.until(()=>h.app.bridge.status.state==='exited');assert.equal(f.attempts(),0);
 await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('yes/no'));await h.ui.mockInput.typeText('yes');h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));
 const forgotten=(await h.client.saveProfile(saved,undefined,true)).profiles[0];assert.equal(forgotten.credential,undefined);
 await h.app.connect(connectionOf(forgotten));await h.until(()=>h.app.terminal.screen().text.includes('password:'));await h.ui.mockInput.typeText(f.password);h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));assert.ok(!h.app.terminal.screen().text.includes(f.password));
});
test('Windows missing vault entry falls back to hidden console input without accepting a stored secret elsewhere',options,async t=>{
 const f=await fixture(t),h=await f.harness();const saved=(await h.client.saveProfile(f.profile,f.password)).profiles[0];
 execFileSync('cmdkey.exe',[`/delete:WASH/SSH/${saved.id}`],{stdio:'ignore'});
 await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('password:'));await h.ui.mockInput.typeText(f.password);h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));assert.equal(f.attempts(),1);assert.ok(!h.app.terminal.screen().text.includes(f.password));
});
