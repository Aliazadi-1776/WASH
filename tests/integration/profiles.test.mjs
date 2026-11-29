import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {spawn,execFileSync} from 'node:child_process';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {sshFixture,enginePath} from './ssh-fixture.mjs';

function find(node,id){if(node.id===id)return node;for(const child of node.getChildren?.()??[]){const result=find(child,id);if(result)return result;}}
const profile=(connection,id='one')=>({...connection,id,name:'Local fixture',auth:'auto',group:'Testing',favorite:false});
async function harness(t){
 const fixture=await sshFixture(),directory=await mkdtemp(join(tmpdir(),'wash-profiles-')),env={...process.env,WASH_CONFIG_DIR:directory};
 const client=new EngineClient(enginePath,{env}),ui=await createTestRenderer({width:120,height:38,kittyKeyboard:true,exitOnCtrlC:false});await client.hello();
 const clipboard={maxWriteBytes:1048576,async read(){return {status:'empty'};},async writeText(){return {status:'written'};},async dispose(){}};
 const app=new WashApp(ui.renderer,client,()=>{},{config:fixture.connection.config},clipboard);
 t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await fixture.close();await rm(directory,{recursive:true,force:true});});
 async function until(predicate,label='profile state'){for(let n=0;n<350;n++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Timed out '+label+'\n'+ui.captureCharFrame());}
 async function click(id,button=0){await ui.renderOnce();const node=find(ui.renderer.root,id);assert.ok(node,'Missing '+id);await ui.mockMouse.click(node.x+1,node.y,button);}
 return {fixture,directory,env,client,ui,app,until,click,node:id=>find(ui.renderer.root,id)};
}

test('saved server editor persists real settings, reopens from sidebar and survives engine restart',async t=>{
 const h=await harness(t);await h.app.initialize();await h.click('action-servers');await h.click('server-add');
 await h.until(()=>h.node('profile-editor').visible);
 for(const [i,value]of ['My SSH server','wash-test','','','',h.fixture.connection.config,'Work'].entries())h.node(`profile-field-${i}`).value=value;
 await h.click('profile-save');await h.until(()=>!h.node('profile-editor').visible&&h.app.library.profiles.length===1,'save completes');
 const source=await readFile(join(h.directory,'config.toml'),'utf8');assert.ok(source.includes('My SSH server'));assert.ok(!source.includes('PRIVATE KEY'));assert.equal((await stat(join(h.directory,'config.toml'))).mode&0o777,0o600);
 await h.click('server-open');await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'),'saved alias opens real SSH');
 await h.ui.mockInput.typeText("printf '__PROFILE_%s__\\n' connected");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__PROFILE_connected__'));
 const other=new EngineClient(enginePath,{env:h.env});try{await other.hello();assert.equal((await other.getConfig()).profiles[0].name,'My SSH server');}finally{await other.shutdown();}
});

test('SSH config import previews aliases, preserves source, skips duplicates; profile deletion preserves live session',async t=>{
 const h=await harness(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));const session=h.app.bridge.session;
 const before=await readFile(h.fixture.connection.config,'utf8');const report=await h.client.importSsh(h.fixture.connection.config);assert.deepEqual(report.entries.map(e=>e.alias),['wash-test']);
 await h.client.importProfiles(report.entries.map(e=>profile({target:e.alias,config:e.config})));await h.app.initialize();await h.ui.renderOnce();
 await h.click('server-more');await h.click('server-tools-item-2');await h.until(()=>h.node('library-name').visible);h.node('library-name-input').value=h.fixture.connection.config;h.ui.mockInput.pressEnter();
 await h.until(()=>h.node('library-confirm').visible&&h.ui.captureCharFrame().includes('Import 1 SSH aliases'),'import preview');await h.click('library-yes');await h.until(()=>!h.node('library-confirm').visible);assert.equal(h.app.library.profiles.length,1);
 assert.equal(await readFile(h.fixture.connection.config,'utf8'),before);
 const list=h.node('server-list');await h.ui.mockMouse.click(list.x+2,list.y,2);await h.click('server-menu-item-5');await h.until(()=>h.node('library-confirm').visible);h.ui.mockInput.pressEscape();await h.until(()=>!h.node('library-confirm').visible);assert.equal(h.app.library.profiles.length,1);
 await h.ui.mockMouse.click(list.x+2,list.y,2);await h.click('server-menu-item-5');await h.click('library-yes');await h.until(()=>h.app.library.profiles.length===0);
 assert.equal(h.app.bridge.session,session);await h.ui.mockInput.typeText("printf '__DELETE_%s__\\n' alive");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__DELETE_alive__'));
});

test('saved grid restores geometry and per-pane connections into fresh independent SSH sessions',async t=>{
 const h=await harness(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));await h.app.gridLayout();await h.until(()=>h.app.paneIds.every(id=>h.node(`terminal-${id}`).screen().text.includes('WASH_TEST>')));
 const originalTab=h.app.activeTabId,originalIds=h.app.paneIds;
 await h.click('action-servers');await h.click('server-more');await h.click('server-tools-item-4');await h.until(()=>h.node('library-name').visible);h.node('library-name-input').value='Operations grid';h.ui.mockInput.pressEnter();await h.until(()=>h.app.library.layouts.length===1,'layout saved');
 assert.equal(h.app.library.layouts[0].panes.length,4);await h.click('server-open');await h.until(()=>h.app.tabCount===2&&h.app.activeTabId!==originalTab&&h.app.paneCount===4);await h.until(()=>h.app.paneIds.every(id=>h.node(`terminal-${id}`).screen().text.includes('WASH_TEST>')),'restored grid sessions');
 assert.ok(h.app.paneIds.every(id=>!originalIds.includes(id)));const saved=h.app.library.layouts[0];assert.equal(saved.tree.type,'split');h.app.selectTab(originalTab);assert.deepEqual(h.app.paneIds,originalIds);
});

test('keyboard search and mouse row mapping select the visible server after scrolling',async t=>{
 const h=await harness(t);await h.client.importProfiles(Array.from({length:32},(_,i)=>({...profile(h.fixture.connection,'p'+i),target:'host-'+i,name:'Server '+String(i).padStart(2,'0')})));await h.app.initialize();await h.ui.renderOnce();
 const list=h.node('server-list');list.focus();for(let i=0;i<25;i++)h.ui.mockInput.pressArrow('down');await h.ui.renderOnce();const selected=list.getSelectedIndex();assert.equal(selected,25);
 const height=list.height,offset=Math.max(0,Math.min(selected-Math.floor(height/2),list.options.length-height));await h.ui.mockMouse.click(list.x+2,list.y+2);assert.equal(list.getSelectedIndex(),offset+2);
 const search=h.node('server-search');search.focus();await h.ui.mockInput.typeText('Server 07');await h.until(()=>list.options.length===1);assert.ok(list.getSelectedOption().name.includes('Server 07'));
});

test('invalid profile or future config is reported without overwriting the file',async t=>{
 const h=await harness(t);await h.client.saveProfile(profile(h.fixture.connection));await assert.rejects(h.client.saveProfile({...profile(h.fixture.connection),auth:'key'}),/identity|key/i);
 await assert.rejects(h.client.saveProfile({...profile(h.fixture.connection),password:'never-store-this'}));
 const path=join(h.directory,'config.toml'),source='version = 99\n';await writeFile(path,source);await assert.rejects(h.client.saveProfile(profile(h.fixture.connection)),/version/);assert.equal(await readFile(path,'utf8'),source);
});

test('sidebar edit, duplicate, favorite and group changes persist through visible actions',async t=>{
 const h=await harness(t);await h.client.saveProfile(profile(h.fixture.connection));await h.app.initialize();await h.ui.renderOnce();
 async function menu(index){const list=h.node('server-list');await h.ui.mockMouse.click(list.x+2,list.y,2);await h.click(`server-menu-item-${index}`);}
 await menu(2);await h.until(()=>h.node('profile-editor').visible);h.node('profile-field-0').value='Renamed server';h.node('profile-field-6').value='Operations';await h.click('profile-save');await h.until(()=>!h.node('profile-editor').visible);assert.equal(h.app.library.profiles[0].name,'Renamed server');assert.equal(h.app.library.profiles[0].group,'Operations');
 await menu(4);await h.until(()=>h.app.library.profiles[0].favorite);await menu(3);await h.until(()=>h.node('profile-editor').visible);await h.click('profile-save');await h.until(()=>h.app.library.profiles.length===2);
 const stored=await h.client.getConfig();assert.equal(new Set(stored.profiles.map(p=>p.id)).size,2);assert.ok(stored.profiles.some(p=>p.name==='Renamed server copy'));
});

test('profile modal blocks clicks and typing from reaching a terminal behind it',async t=>{
 const h=await harness(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));await h.click('action-servers');await h.click('server-add');
 const terminal=h.app.terminal;await h.ui.mockMouse.click(terminal.x+1,terminal.y);await h.ui.mockInput.typeText('STAYS_IN_EDITOR');
 await h.until(()=>h.node('profile-field-0').value.includes('STAYS_IN_EDITOR'));assert.ok(!terminal.screen().text.includes('STAYS_IN_EDITOR'));assert.ok(h.node('library-shade').visible);
 h.ui.mockInput.pressEscape();await h.until(()=>!h.node('profile-editor').visible&&!h.node('library-shade').visible);
});

test('private SSH agent authenticates a real OpenSSH terminal without touching the desktop agent',async t=>{
 const h=await harness(t),socket=join(h.fixture.directory,'agent.sock');const agent=spawn('ssh-agent',['-D','-a',socket],{stdio:'ignore'});t.after(()=>agent.kill('SIGTERM'));
 for(let i=0;i<100;i++){if(await stat(socket).then(()=>true,()=>false))break;await delay(20);}
 const env={...h.env,SSH_AUTH_SOCK:socket};execFileSync('ssh-add',[join(h.fixture.directory,'client')],{env,stdio:'ignore'});
 const client=new EngineClient(enginePath,{env});t.after(()=>client.shutdown());await client.hello();let text='';const session=await client.create({...h.fixture.connection,auth:'agent',cols:80,rows:24},{created(){},data(bytes){text+=Buffer.from(bytes).toString();},event(){}});
 for(let i=0;i<300&&!text.includes('WASH_TEST>');i++)await delay(10);assert.ok(text.includes('WASH_TEST>'),'real SSH agent login');client.input(session,Buffer.from("printf '__AGENT_%s__\\n' ok\r"));for(let i=0;i<300&&!text.includes('__AGENT_ok__');i++)await delay(10);assert.ok(text.includes('__AGENT_ok__'));await client.close(session);
});
