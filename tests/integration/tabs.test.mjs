import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {sshFixture,enginePath} from './ssh-fixture.mjs';

function find(node,id){if(node.id===id)return node;for(const child of node.getChildren?.()??[]){const result=find(child,id);if(result)return result;}}
async function harness(t){
  const fixture=await sshFixture(),client=new EngineClient(enginePath),ui=await createTestRenderer({width:130,height:32,kittyKeyboard:true,exitOnCtrlC:false});
  await client.hello();const app=new WashApp(ui.renderer,client,()=>{}, {config:fixture.connection.config});
  t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await fixture.close();});
  async function until(predicate,label='workspace'){for(let n=0;n<300;n++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Timed out: '+label+'\n'+ui.captureCharFrame());}
  async function command(value){await ui.mockInput.typeText(value);ui.mockInput.pressEnter();}
  async function marker(value){await command(`printf '__TAB_%s__\\n' '${value}'`);await until(()=>app.terminal.screen().text.includes(`__TAB_${value}__`));}
  return {fixture,client,ui,app,until,command,marker,node:id=>find(ui.renderer.root,id)};
}

test('four real SSH tabs preserve independent shell state, mouse/keyboard switching and middle-click close',async(t)=>{
  const h=await harness(t),ids=[],sessions=[];
  await h.app.connect(h.fixture.connection);ids.push(h.app.activeTabId);
  for(let i=0;i<4;i++){
    if(i)ids.push(await h.app.newTab(h.fixture.connection));
    await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
    sessions.push(h.app.bridge.session);await h.command(`WASH_TAB_ID=${i}`);await h.marker(`created_${i}`);
  }
  assert.equal(new Set(sessions).size,4);assert.equal(h.app.tabCount,4);
  h.ui.mockInput.pressKey('1',{meta:true});await h.until(()=>h.app.activeTabId===ids[0]);
  await h.command(`printf '__VALUE_%s__\\n' "$WASH_TAB_ID"`);await h.until(()=>h.app.terminal.screen().text.includes('__VALUE_0__'));
  const third=h.node(`tab-${ids[2]}`);await h.ui.mockMouse.click(third.x+2,third.y);await h.until(()=>h.app.activeTabId===ids[2]);
  await h.command(`printf '__VALUE_%s__\\n' "$WASH_TAB_ID"`);await h.until(()=>h.app.terminal.screen().text.includes('__VALUE_2__'));
  const second=h.node(`tab-${ids[1]}`);await h.ui.mockMouse.click(second.x+2,second.y,1);await h.until(()=>h.app.tabCount===3);
  assert.equal(h.app.bridge.session,sessions[2]);await h.marker('survived_other_close');
  await h.command('exit 9');await h.until(()=>h.app.bridge.status.state==='exited');
  h.app.selectTab(ids[0]);await h.marker('survived_other_exit');
});

test('tab context menu renames, reconnect preserves the name, close button affects only its tab',async(t)=>{
  const h=await harness(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
  const first=h.app.activeTabId,second=await h.app.newTab(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
  const tab=h.node(`tab-${second}`);await h.ui.mockMouse.click(tab.x+2,tab.y,2);await h.until(()=>h.node('tab-menu').visible);
  const rename=h.node('tab-menu-item-1');await h.ui.mockMouse.click(rename.x+1,rename.y);await h.until(()=>h.node('rename-dialog').visible);
  await h.ui.mockInput.typeText('Staging');h.ui.mockInput.pressEnter();await h.until(()=>!h.node('rename-dialog').visible&&h.ui.captureCharFrame().includes('Staging'));
  await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));assert.ok(h.ui.captureCharFrame().includes('Staging'));
  const current=h.node(`tab-${second}`);await h.ui.mockMouse.click(current.x+current.width-2,current.y);await h.until(()=>h.app.tabCount===1&&h.app.activeTabId===first);await h.marker('close_button_isolated');
});

test('closing a tab during SSH creation leaves no orphan and background output survives a tab switch',async(t)=>{
  const h=await harness(t);await h.app.connect(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
  const first=h.app.activeTabId;
  await h.command("(sleep 0.2; printf '__BACKGROUND_%s__\\n' kept) &");
  const opening=h.app.newTab(h.fixture.connection),pending=h.app.activeTabId;
  await h.app.closeTab(pending);await opening;assert.equal(h.app.tabCount,1);assert.equal(h.app.activeTabId,first);
  await h.until(()=>h.app.terminal.screen().text.includes('__BACKGROUND_kept__'));
  const pid=h.client.process.pid;let children;
  for(let n=0;n<100;n++){children=(await readFile(`/proc/${pid}/task/${pid}/children`,'utf8')).trim().split(/\s+/).filter(Boolean);if(children.length===1)break;await delay(10);}
  assert.equal(children.length,1);await h.marker('creation_cancel_clean');
});
