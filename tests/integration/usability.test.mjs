import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {sshFixture,enginePath} from './ssh-fixture.mjs';

export function memoryClipboard() {
  const values={clipboard:'',primary:''};
  return {values,maxWriteBytes:1024*1024,
    async read({selection='clipboard'}) {return values[selection]?{status:'read',representation:{mimeType:'text/plain',bytes:Buffer.from(values[selection])}}:{status:'empty'};},
    async writeText(text,{selection='clipboard'}={}) {values[selection]=text;return {status:'written'};},
    async clear({selection='clipboard'}={}) {values[selection]='';return {status:'cleared'};},
    async dispose() {},
  };
}
function byId(node,id) {if(node.id===id)return node;for(const child of node.getChildren?.()??[]){const found=byId(child,id);if(found)return found;}}
async function setup(t) {
  const fixture=await sshFixture(),client=new EngineClient(enginePath),ui=await createTestRenderer({width:110,height:32,kittyKeyboard:true,exitOnCtrlC:false});
  const host=memoryClipboard();let quit=false;
  await client.hello();
  const app=new WashApp(ui.renderer,client,()=>{quit=true;},{config:fixture.connection.config},host);
  t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await fixture.close();});
  async function until(predicate,label='UI state'){for(let n=0;n<300;n++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Timed out: '+label+'\n'+ui.captureCharFrame());}
  async function command(text){await ui.mockInput.typeText(text);ui.mockInput.pressEnter();}
  async function click(id){await ui.renderOnce();const node=byId(ui.renderer.root,id);assert.ok(node,'Missing control '+id);await ui.mockMouse.click(node.x+1,node.y);}
  return {fixture,client,ui,host,app,until,command,click,quit:()=>quit,node:(id)=>byId(ui.renderer.root,id)};
}

test('visible connection form supports middle-click paste, SSH alias port, Tab and Enter',async(t)=>{
  const h=await setup(t);await h.ui.renderOnce();
  for(const label of ['Connect','Copy','Paste','Help','Quit'])assert.ok(h.ui.captureCharFrame().includes(label));
  h.host.values.primary='wash-test';const field=h.node('connection-field-0');
  await h.ui.mockMouse.click(field.x+1,field.y,1);
  await h.until(()=>field.value==='wash-test','middle-click into host field');
  h.ui.mockInput.pressTab();await h.until(()=>h.node('connection-field-1').focused,'Tab advances field');
  h.ui.mockInput.pressTab({shift:true});h.ui.mockInput.pressEnter();
  await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'),'connection through form using SSH-config port');
});

test('native terminal selection copies; Copy/Paste buttons and middle click operate on the right session',async(t)=>{
  const h=await setup(t);await h.app.connect(h.fixture.connection);
  await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
  const text='COPY_SELECTED_TEXT';await h.command(`printf '%s\\n' '${text}'`);
  await h.until(()=>h.app.terminal.screen().lines.some(line=>line.trim()===text));
  const row=h.app.terminal.screen().lines.findIndex(line=>line.trim()===text);
  const terminal=h.app.terminal;
  await h.ui.mockMouse.drag(terminal.x,terminal.y+row,terminal.x+text.length-1,terminal.y+row);
  await h.until(()=>h.host.values.clipboard===text&&h.host.values.primary===text,'selection copied to desktop selections');
  h.host.values.clipboard='';await h.click('action-copy');
  await h.until(()=>h.host.values.clipboard===text,'Copy button retains selection across toolbar click');
  h.host.values.primary="printf '__MIDDLE_%s__\\n' ok";
  await h.ui.mockMouse.click(terminal.x+3,terminal.y+2,1);h.ui.mockInput.pressEnter();
  await h.until(()=>terminal.screen().text.includes('__MIDDLE_ok__'),'middle-click paste reaches remote shell');
  h.host.values.clipboard="printf '__BUTTON_%s__\\n' ok\n";
  await h.click('action-paste');await delay(40);await h.ui.renderOnce();
  assert.ok(!terminal.screen().text.includes('__BUTTON_ok__'),'paste does not auto-execute');
  h.ui.mockInput.pressEnter();await h.until(()=>terminal.screen().text.includes('__BUTTON_ok__'),'Paste button uses bracketed paste');
  await h.ui.mockMouse.click(terminal.x+2,terminal.y+1,2);
  await h.until(()=>h.node('context-menu').visible,'right-click menu');
  assert.ok(h.ui.captureCharFrame().includes('Copy selection'));
  h.ui.mockInput.pressEscape();await h.until(()=>!h.node('context-menu').visible,'Escape closes context menu');
});

test('discoverable Help and Quit work by clicking; clipboard shortcuts are encoded separately from Ctrl+C',async(t)=>{
  const h=await setup(t);await h.ui.renderOnce();await h.click('action-help');
  await h.until(()=>h.node('help').visible,'help opens');
  assert.ok(h.ui.captureCharFrame().includes('Middle click'));
  h.ui.mockInput.pressEscape();await h.until(()=>!h.node('help').visible,'help closes');
  h.host.values.clipboard='wash-test';h.ui.mockInput.pressKey('v',{ctrl:true,shift:true});
  await h.until(()=>h.node('connection-field-0').value==='wash-test','Ctrl+Shift+V pastes into form');
  await h.click('action-quit');await h.until(()=>h.quit(),'Quit button');
});

test('80-column terminal keeps all toolbar actions reachable through More',async t=>{
 const h=await setup(t);h.ui.resize(80,24);await h.ui.renderOnce();assert.ok(h.node('action-more').visible);await h.click('action-more');
 await h.until(()=>h.node('toolbar-more-menu').visible);await h.click(h.node('toolbar-more-menu').getChildren().find(item=>item.plainText.includes('Help')).id);await h.until(()=>h.node('help').visible);h.ui.mockInput.pressEscape();
 await h.click('action-more');await h.click(h.node('toolbar-more-menu').getChildren().find(item=>item.plainText.includes('Quit')).id);await h.until(()=>h.quit());
});

test('F12 prefix opens help, creates/switches tabs and sends an actual remote F12 when doubled',async t=>{
 const h=await setup(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
 const first=h.app.activeTabId;
 h.ui.mockInput.pressKey('F12');h.ui.mockInput.pressKey('h');await h.until(()=>h.node('help').visible);h.ui.mockInput.pressEscape();
 h.ui.mockInput.pressKey('F12');h.ui.mockInput.pressKey('t');await h.until(()=>h.app.tabCount===2);
 h.ui.mockInput.pressKey('F12');h.ui.mockInput.pressKey('1');await h.until(()=>h.app.activeTabId===first&&h.app.terminal.focused);
 await h.command("printf '__F12_BYTES_BEGIN__\\n'; stty -echo -icanon; od -An -t x1 -N5; stty echo icanon");
 await h.until(()=>h.app.terminal.screen().lines.some(line=>line.trim()==='__F12_BYTES_BEGIN__'));
 h.ui.mockInput.pressKey('F12');h.ui.mockInput.pressKey('F12');
 await h.until(()=>h.app.terminal.screen().text.includes('1b 5b 32 34 7e'),'native F12 escape sequence reaches the SSH peer');
});
