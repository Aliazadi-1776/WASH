import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {sshFixture,enginePath} from './ssh-fixture.mjs';
function find(node,id){if(node.id===id)return node;for(const child of node.getChildren?.()??[]){const found=find(child,id);if(found)return found;}}
async function setup(t){
 const fixture=await sshFixture(),config=await mkdtemp(join(tmpdir(),'wash-commands-'));const client=new EngineClient(enginePath,{env:{...process.env,WASH_CONFIG_DIR:config}});await client.hello();
 let copied='';const ui=await createTestRenderer({width:110,height:32,kittyKeyboard:true,exitOnCtrlC:false});const clipboard={maxWriteBytes:1048576,async read(){return {status:'empty'};},async writeText(text){copied=text;return {status:'written'};},async dispose(){}};
 const app=new WashApp(ui.renderer,client,()=>{},{config:fixture.connection.config},clipboard);t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await fixture.close();await rm(config,{recursive:true,force:true});});
 async function until(predicate,label='command state'){for(let i=0;i<300;i++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Timed out '+label+'\n'+ui.captureCharFrame());}
 async function open(query=''){ui.mockInput.pressKey(' ',{ctrl:true});ui.mockInput.pressKey('p');await until(()=>find(ui.renderer.root,'command-search').focused);if(query)await ui.mockInput.typeText(query);await ui.renderOnce();}
 return {fixture,client,ui,app,until,open,copied:()=>copied,node:id=>find(ui.renderer.root,id)};
}

test('command search runs real splits, shows live counts and Escape returns input to the SSH pane',async t=>{
 const h=await setup(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
 await h.open('split right');assert.equal(h.node('command-list').options.length,1);h.ui.mockInput.pressEnter();await h.until(()=>h.app.paneCount===2&&h.app.terminal.screen().text.includes('WASH_TEST>'),'real split created');await h.until(()=>h.ui.captureCharFrame().includes('1 tab · 2 panes'),'actual status counts');
 await h.open('NO_SUCH_COMMAND');await h.until(()=>h.node('command-empty').visible);h.ui.mockInput.pressEnter();await h.ui.renderOnce();assert.equal(h.app.paneCount,2);assert.ok(h.node('command-picker').visible);
 h.ui.mockInput.pressEscape();await h.until(()=>!h.node('command-picker').visible&&h.app.terminal.focused);await h.ui.mockInput.typeText("printf '__PICKER_%s__\\n' restored");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__PICKER_restored__'));
});

test('command search finds saved servers and tabs; mouse selection opens an actual SSH session',async t=>{
 const h=await setup(t);await h.client.saveProfile({...h.fixture.connection,id:'local',name:'Fixture server',group:'Testing',auth:'auto',favorite:false});await h.app.initialize();
 await h.open('Fixture server');await h.until(()=>h.node('command-list').options.length===1);const list=h.node('command-list');await h.ui.mockMouse.click(list.x+3,list.y);await h.until(()=>!h.node('command-picker').visible&&h.app.terminal.screen().text.includes('WASH_TEST>'));
 const original=h.app.activeTabId;await h.app.newTab(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));await h.open('switch tab');await h.until(()=>h.node('command-list').options.length===2);h.ui.mockInput.pressEnter();await h.until(()=>h.app.activeTabId===original);assert.equal(h.app.tabCount,2);
});

test('80-column command picker supports arrows and outside dismiss without losing a connection draft',async t=>{
 const h=await setup(t);h.ui.resize(80,24);h.node('connection-field-0').value='draft-host';await h.open('split');h.ui.mockInput.pressArrow('down');await h.ui.renderOnce();assert.equal(h.node('command-list').getSelectedIndex(),1);
 const shade=h.node('command-shade');await h.ui.mockMouse.click(shade.x,shade.y);await h.until(()=>!h.node('command-picker').visible);assert.equal(h.node('connection-field-0').value,'draft-host');assert.ok(h.node('connection-field-0').focused);assert.equal(h.app.paneCount,1);
});

test('keyboard-only profile creation, SSH import, screen copy and saved layout open use real sessions',async t=>{
 const h=await setup(t);await h.app.initialize();await h.open('Add saved server');h.ui.mockInput.pressEnter();await h.until(()=>h.node('profile-field-0').focused);
 const values=['Keyboard server','wash-test','','','',h.fixture.connection.config,'Keyboard'];
 for(const [i,value]of values.entries()){if(value)await h.ui.mockInput.typeText(value);if(i<values.length-1)h.ui.mockInput.pressTab();}
 h.ui.mockInput.pressKey('\x1b[15~');await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'),'keyboard saved profile connected');
 assert.equal(h.app.library.profiles[0].name,'Keyboard server');
 await h.ui.mockInput.typeText("printf '__KEYBOARD_%s__\\n' output");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__KEYBOARD_output__'));
 await h.open('Copy visible terminal screen');h.ui.mockInput.pressEnter();await h.until(()=>h.copied().includes('__KEYBOARD_output__'));
 await h.open('Import another SSH config file');h.ui.mockInput.pressEnter();await h.until(()=>h.node('library-name-input').focused);await h.ui.mockInput.typeText(h.fixture.connection.config);h.ui.mockInput.pressEnter();await h.until(()=>h.node('library-confirm').visible);h.ui.mockInput.pressEnter();await h.until(()=>!h.node('library-confirm').visible);assert.equal(h.app.library.profiles.length,1);
 await h.open('Save current layout');h.ui.mockInput.pressEnter();await h.until(()=>h.node('library-name-input').focused);await h.ui.mockInput.typeText('Keyboard layout');h.ui.mockInput.pressEnter();await h.until(()=>h.app.library.layouts.length===1);
 const original=h.app.bridge.session;await h.open('Open layout Keyboard layout');h.ui.mockInput.pressEnter();await h.until(()=>h.app.tabCount===2&&h.app.terminal.screen().text.includes('WASH_TEST>'));assert.notEqual(h.app.bridge.session,original);
});

test('leader creates and closes tabs, resizes a real PTY and opens a keyboard context menu',async t=>{
 const h=await setup(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));const original=h.app.activeTabId;
 const prefix=key=>{h.ui.mockInput.pressKey(' ',{ctrl:true});h.ui.mockInput.pressKey(key);};prefix('t');await h.until(()=>h.app.tabCount===2);assert.ok(h.node('connection-field-0').focused);prefix('1');await h.until(()=>h.app.activeTabId===original);
 await h.open('Split right');h.ui.mockInput.pressEnter();await h.until(()=>h.app.paneCount===2&&h.app.terminal.screen().text.includes('WASH_TEST>'));const width=h.app.terminal.width;
 h.ui.mockInput.pressKey(' ',{ctrl:true});h.ui.mockInput.pressArrow('right');await h.until(()=>h.app.terminal.width>width);const expected=h.app.terminal.width;
 await h.ui.mockInput.typeText("printf '__KEYSIZE_%s__\\n' \"$(stty size)\"");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes(` ${expected}__`));
 prefix('m');await h.until(()=>h.node('context-menu').visible);h.ui.mockInput.pressArrow('up');h.ui.mockInput.pressEnter();await h.until(()=>h.node('help').visible);h.ui.mockInput.pressEscape();await h.until(()=>h.app.terminal.focused);
 prefix('x');await h.until(()=>h.app.paneCount===1);prefix('w');await h.until(()=>h.app.tabCount===1&&h.app.activeTabId!==original);
});

test('sidebar closes by its visible button, leader or Escape; another server opens beside the first',async t=>{
 const h=await setup(t),second=await sshFixture();t.after(()=>second.close());
 await h.client.saveProfile({...second.connection,id:'second-host',name:'Second actual server',group:'Testing',auth:'auto',favorite:false});await h.app.initialize();
 await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));const firstPane=h.app.activePaneId,firstSession=h.app.bridge.session;
 await h.ui.mockInput.typeText("export FIRST_ONLY=yes; printf '__FIRST_%s__\\n' retained");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__FIRST_retained__'));
 const narrow=h.app.terminal.width,close=h.node('server-hide');await h.ui.mockMouse.click(close.x+1,close.y);await h.until(()=>!h.node('server-library').visible&&h.app.terminal.width>narrow);assert.equal(h.app.bridge.session,firstSession);
 const prefix=key=>{h.ui.mockInput.pressKey(' ',{ctrl:true});h.ui.mockInput.pressKey(key);};prefix('s');await h.until(()=>h.node('server-search').focused);prefix('s');await h.until(()=>!h.node('server-library').visible);
 prefix('s');await h.until(()=>h.node('server-search').focused);h.ui.mockInput.pressEscape();await h.until(()=>!h.node('server-library').visible&&h.app.terminal.focused);
 prefix('d');await h.until(()=>h.app.paneCount===2&&h.node('connection-field-0').focused);assert.equal(h.node('connection-field-0').value,'');h.ui.mockInput.pressEscape();await h.until(()=>h.app.paneCount===1);assert.equal(h.app.bridge.session,firstSession);
 prefix('d');await h.until(()=>h.app.paneCount===2&&h.node('connection-field-0').focused);await h.open('Connect Second actual server');h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
 assert.equal(h.app.tabCount,1);assert.equal(h.app.paneCount,2);assert.notEqual(h.app.bridge.session,firstSession);
 const left=h.node(`terminal-${firstPane}`),right=h.app.terminal;assert.ok(right.x>left.x);assert.ok(left.visible&&right.visible);
 await h.ui.mockInput.typeText("printf '__SECOND_%s__\\n' \"${FIRST_ONLY:-separate}\"");h.ui.mockInput.pressEnter();await h.until(()=>right.screen().text.includes('__SECOND_separate__'));assert.ok(left.screen().text.includes('__FIRST_retained__'));
});

test('connection-form saved picker cancels without losing a draft and opens the chosen host in the existing split',async t=>{
 const h=await setup(t),second=await sshFixture();t.after(()=>second.close());
 await h.client.saveProfile({...second.connection,id:'picker-host',name:'Chosen saved server',group:'Picker group',auth:'auto',favorite:false});await h.app.initialize();await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
 const first=h.app.activePaneId,firstSession=h.app.bridge.session;await h.ui.mockInput.typeText("FIRST_PICKER=original; printf '__FIRST_%s__\\n' ready");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__FIRST_ready__'));
 const pane=await h.app.split('vertical',null);h.ui.resize(80,24);await h.ui.flush();const input=h.node('connection-field-0');input.value='keep-this-draft';h.node('connection-field-1').value='keep-user';h.node('connection-field-1').focus();
 h.ui.mockInput.pressKey('F4');await h.until(()=>h.node('command-search').focused);assert.match(h.node('command-picker').title,/Saved servers/);await h.ui.mockInput.typeText('no-such-profile');await h.until(()=>h.node('command-empty').visible);h.ui.mockInput.pressEscape();await h.until(()=>!h.node('command-picker').visible&&h.node('connection-field-1').focused);
 assert.equal(input.value,'keep-this-draft');assert.equal(h.node('connection-field-1').value,'keep-user');assert.equal(h.app.paneCount,2);assert.equal(h.app.activePaneId,pane);
 const button=h.node('connection-saved');await h.ui.mockMouse.click(button.x+1,button.y);await h.until(()=>h.node('command-search').focused);await h.ui.mockInput.typeText('wash-test Picker group');await h.until(()=>h.node('command-list').options.length===1);const list=h.node('command-list');await h.ui.mockMouse.click(list.x+2,list.y);
 await h.until(()=>h.app.terminal.focused&&h.app.terminal.screen().text.includes('WASH_TEST>'));assert.equal(h.app.activePaneId,pane);assert.equal(h.app.paneCount,2);assert.equal(h.app.tabCount,1);assert.notEqual(h.app.bridge.session,firstSession);
 h.ui.resize(110,32);h.app.focusPane(first);assert.equal(h.app.bridge.session,firstSession);await h.ui.mockInput.typeText("printf '__PRESERVED_%s__\\n' \"$FIRST_PICKER\"");h.ui.mockInput.pressEnter();await h.until(()=>h.app.terminal.screen().text.includes('__PRESERVED_original__'));
 await h.open('Change server in focused pane');h.ui.mockInput.pressEnter();await h.until(()=>h.node('connection-field-0').focused);input.value='changed-draft';h.ui.mockInput.pressKey('F4');await h.until(()=>h.node('command-search').focused);h.ui.mockInput.pressEscape();await h.until(()=>h.node('connection-form').visible&&input.focused);assert.equal(input.value,'changed-draft');assert.equal(h.app.bridge.session,firstSession);
 await h.open('NO_SUCH_COMMAND');assert.equal(h.node('command-picker').title,' Commands ');h.ui.mockInput.pressEscape();
});

test('saved picker has an honest empty state; blank host errors explain both connection choices',async t=>{
 const h=await setup(t);await h.app.initialize();h.ui.resize(80,18);h.ui.mockInput.pressEnter();await h.until(()=>h.ui.captureCharFrame().includes('Enter a host, or choose Saved servers'));
 assert.ok(!h.ui.captureCharFrame().includes('expected string'));h.ui.mockInput.pressKey('F4');await h.until(()=>h.node('command-picker').visible&&h.node('command-empty').visible);h.ui.mockInput.pressEnter();assert.equal(h.app.tabCount,1);assert.equal(h.app.paneCount,1);assert.equal(h.app.bridge.session,undefined);
 h.ui.mockInput.pressEscape();await h.until(()=>h.node('connection-field-0').focused&&!h.node('command-picker').visible);assert.ok(h.node('connection-saved').y<h.node('connection-field-0').y);
});
