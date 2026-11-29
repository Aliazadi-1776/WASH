import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {connectionOf} from '../../packages/tui/dist/ui/library.js';
import {enginePath} from './ssh-fixture.mjs';
import {secretFixture,passwordPeer} from './secret-fixture.mjs';
const profile=connection=>({...connection,id:'saved-test',name:'Saved password server',group:'',favorite:false});
async function harness(t,env){
 const client=new EngineClient(enginePath,{env});await client.hello();const ui=await createTestRenderer({width:110,height:32,kittyKeyboard:true,exitOnCtrlC:false});
 const clipboard={maxWriteBytes:1048576,async read(){return {status:'empty'};},async writeText(){return {status:'written'};},async dispose(){}};
 const app=new WashApp(ui.renderer,client,()=>{},{},clipboard);t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();});
 const node=id=>ui.renderer.root.findDescendantById(id);
 async function until(predicate,label='saved authentication'){for(let i=0;i<500;i++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Timed out: '+label);}
 return {client,ui,app,node,until};
}
async function assertPrivate(client,password){
 const ids=[client.process.pid,...(await readFile(`/proc/${client.process.pid}/task/${client.process.pid}/children`,'utf8')).trim().split(/\s+/u).filter(Boolean)];
 for(const id of ids)for(const name of ['cmdline','environ'])assert.ok(!(await readFile(`/proc/${id}/${name}`,'utf8')).includes(password),`secret leaked into ${name}`);
}
test('profile password saves to encrypted OS vault and OpenSSH logs in automatically after an engine restart',{timeout:25000},async t=>{
 const vault=await secretFixture(t),peer=await passwordPeer(t),h=await harness(t,vault.env);await h.app.initialize();h.app.library.add(peer.connection);await h.ui.flush();
 const field=h.node('profile-password');field.focus();await h.ui.mockInput.pasteBracketedText(peer.password);await h.ui.flush();assert.ok(!h.ui.captureCharFrame().includes(peer.password));assert.match(field.plainText,/^•+$/u);assert.equal(field.getSelectedText(),'');
 h.ui.mockInput.pressEnter();await h.until(()=>!h.node('profile-editor').visible);assert.equal(field.secret(),'');assert.equal(h.node('connection-form').visible,false);const initialList=h.node('server-list');await h.ui.mockMouse.click(initialList.x+2,initialList.y);await h.ui.mockMouse.click(initialList.x+2,initialList.y);await h.until(()=>h.app.terminal.focused&&h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'),'Save then double-click automatic login');
 const config=await h.client.getConfig(),saved=config.profiles[0];assert.equal(saved.credential,saved.id);assert.equal(await vault.lookup(saved.id),peer.password);
 const stored=await readFile(join(vault.directory,'wash/config.toml'),'utf8');assert.ok(!stored.includes(peer.password));assert.ok(!JSON.stringify(config).includes(peer.password));assert.ok(!h.app.terminal.screen().text.includes(peer.password));await assertPrivate(h.client,peer.password);
 const keyring=await readFile(join(vault.directory,'data/keyrings/login.keyring'));assert.ok(!keyring.includes(Buffer.from(peer.password)),'keyring must not store plaintext');
 h.app.library.editor.show(undefined,saved);h.node('profile-password').focus();await h.ui.mockInput.typeText('cancelled replacement');h.ui.mockInput.pressEscape();await h.until(()=>!h.node('profile-editor').visible);assert.equal(h.node('profile-password').secret(),'');assert.equal(await vault.lookup(saved.id),peer.password);
 const restarted=await harness(t,vault.env);await restarted.app.initialize();await restarted.ui.flush();assert.ok(restarted.node('server-library').visible);assert.equal(restarted.node('connection-form').visible,false);const list=restarted.node('server-list');await restarted.ui.mockMouse.click(list.x+2,list.y);await restarted.ui.mockMouse.click(list.x+2,list.y);await restarted.until(()=>restarted.app.terminal.focused&&restarted.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'),'double-click automatic login and keyboard focus after restart');
 assert.equal(peer.attempts(),2);await restarted.ui.mockInput.typeText('ping');restarted.ui.mockInput.pressEnter();await restarted.until(()=>restarted.app.terminal.screen().text.includes('__PASSWORD_CHANNEL_PONG__'));
});
test('wrong stored password is tried once; endpoint changes and copied references cannot send it elsewhere',{timeout:20000},async t=>{
 const vault=await secretFixture(t),peer=await passwordPeer(t),h=await harness(t,vault.env);const saved=(await h.client.saveProfile(profile(peer.connection),'intentionally wrong')).profiles[0];
 await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('Permission denied'));assert.equal(peer.attempts(),1);assert.ok(!h.app.terminal.screen().text.includes('intentionally wrong'));
 await assert.rejects(h.client.create({...connectionOf(saved),target:'other-host',cols:80,rows:24},{created(){},data(){},event(){}}),/different connection settings/);
 const duplicate=(await h.client.saveProfile({...saved,id:'copy',name:'Copy'})).profiles.find(p=>p.id==='copy');assert.equal(duplicate.credential,undefined);assert.equal(await vault.lookup('copy'),null);
 const updated=(await h.client.saveProfile({...saved,target:'other-host'})).profiles[0];assert.equal(updated.credential,undefined);assert.equal(await vault.lookup(saved.id),null);
});
test('saved password never accepts a first-use host key; explicit confirmation stays in the SSH terminal',{timeout:20000},async t=>{
 const vault=await secretFixture(t),peer=await passwordPeer(t),h=await harness(t,vault.env);await writeFile(peer.known,'');await writeFile(peer.config,peer.source.replace('StrictHostKeyChecking yes','StrictHostKeyChecking ask'));
 const saved=(await h.client.saveProfile(profile(peer.connection),peer.password)).profiles[0];await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('yes/no'));assert.equal(peer.attempts(),0);
 await h.ui.mockInput.typeText('no');h.ui.mockInput.pressEnter();await h.until(()=>h.app.bridge.status.state==='exited');assert.equal(peer.attempts(),0);
 await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('yes/no'));await h.ui.mockInput.typeText('yes');h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));assert.equal(peer.attempts(),1);
});
test('forget removes the vault entry, preserves the server and restores interactive password entry',{timeout:20000},async t=>{
 const vault=await secretFixture(t),peer=await passwordPeer(t),h=await harness(t,vault.env);const saved=(await h.client.saveProfile(profile(peer.connection),peer.password)).profiles[0];
 await h.app.initialize();h.node('server-list').focus();h.ui.mockInput.pressKey('F2');await h.until(()=>h.node('profile-editor').visible);assert.match(h.node('profile-password').placeholder,/Password saved/);h.node('profile-field-0').cursorOffset=0;h.ui.mockInput.pressKey('\x1b[3~',{ctrl:true});h.ui.mockInput.pressEnter();await h.until(()=>!h.node('profile-editor').visible);assert.equal((await h.client.getConfig()).profiles[0].credential,saved.id,'ordinary Ctrl+Delete editing cannot forget a password');h.node('server-list').focus();h.ui.mockInput.pressKey('F2');await h.until(()=>h.node('profile-editor').visible);h.ui.mockInput.pressKey('\x1b[3~',{ctrl:true,shift:true});h.ui.mockInput.pressEnter();await h.until(()=>!h.node('profile-editor').visible);const forgotten=(await h.client.getConfig()).profiles[0];assert.equal(forgotten.credential,undefined);assert.equal(await vault.lookup(saved.id),null);
 await h.app.connect(connectionOf(forgotten));await h.until(()=>h.app.terminal.screen().text.includes('password:'));await h.ui.mockInput.typeText(peer.password);h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));assert.ok(!h.app.terminal.screen().text.includes(peer.password));
});
test('unavailable vault refuses storage and never writes a password; saved login falls back to a hidden terminal prompt',{timeout:20000},async t=>{
 const vault=await secretFixture(t),peer=await passwordPeer(t),writer=await harness(t,vault.env),broken=await harness(t,{...vault.env,WASH_SECRET_TOOL:'/nonexistent-wash-secret-tool'});
 await assert.rejects(broken.client.saveProfile(profile(peer.connection),peer.password),/Secure password storage failed/);assert.equal((await broken.client.getConfig()).profiles.length,0);
 const saved=(await writer.client.saveProfile(profile(peer.connection),peer.password)).profiles[0];await broken.app.connect(connectionOf(saved));await broken.until(()=>broken.app.terminal.screen().text.includes('password:'));await broken.ui.mockInput.typeText(peer.password);broken.ui.mockInput.pressEnter();await broken.until(()=>broken.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));assert.ok(!broken.app.terminal.screen().text.includes(peer.password));
 await writer.client.deleteProfile(saved.id);assert.equal(await vault.lookup(saved.id),null);
});

test('a stalled keyring cannot block terminal control or graceful engine shutdown',{timeout:10000},async t=>{
 const vault=await secretFixture(t);const script=join(vault.directory,'stalled-provider');await writeFile(script,'#!/bin/sh\nexec sleep 60\n',{mode:0o700});
 const h=await harness(t,{...vault.env,WASH_SECRET_TOOL:script}),pending=h.client.saveProfile(profile({target:'unused-host',auth:'password'}),'synthetic only').catch(e=>e);await delay(100);
 const start=Date.now();assert.equal((await h.client.getConfig()).profiles.length,0);assert.ok(Date.now()-start<1000,'terminal engine control remained responsive');await h.client.shutdown();assert.ok(Date.now()-start<2000,'shutdown cancelled the keyring subprocess');assert.ok(await pending instanceof Error);
});

test('saved picker reuses the OS-vault password in a new split without creating another tab',{timeout:20000},async t=>{
 const vault=await secretFixture(t),peer=await passwordPeer(t),h=await harness(t,vault.env);const saved=(await h.client.saveProfile(profile(peer.connection),peer.password)).profiles[0];await h.app.initialize();await h.app.connect(connectionOf(saved));await h.until(()=>h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));const firstSession=h.app.bridge.session,first=h.app.activePaneId;
 const pane=await h.app.split('vertical',null);h.ui.mockInput.pressKey('F4');await h.until(()=>h.node('command-search').focused);await h.ui.mockInput.typeText('Saved password server');h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.focused&&h.app.terminal.screen().text.includes('PASSWORD_AUTH_OK>'));
 assert.equal(h.app.activePaneId,pane);assert.equal(h.app.paneCount,2);assert.equal(h.app.tabCount,1);assert.notEqual(h.app.bridge.session,firstSession);assert.equal(peer.attempts(),2);assert.ok(!h.app.terminal.screen().text.includes(peer.password));h.app.focusPane(first);assert.equal(h.app.bridge.session,firstSession);await h.ui.mockInput.typeText('ping');h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__PASSWORD_CHANNEL_PONG__'));
});
