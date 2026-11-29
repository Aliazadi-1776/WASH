import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';import {join} from 'node:path';import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';import {EngineClient} from '../../packages/tui/dist/ipc/client.js';import {WashApp} from '../../packages/tui/dist/app.js';import {sshFixture,enginePath} from './ssh-fixture.mjs';
function find(node,id){if(node.id===id)return node;for(const child of node.getChildren?.()??[]){const result=find(child,id);if(result)return result;}}
function collect(node){return [node,...(node.getChildren?.()??[]).flatMap(collect)];}
async function harness(t){
 const fixture=await sshFixture(),client=new EngineClient(enginePath),ui=await createTestRenderer({width:120,height:40,kittyKeyboard:true,exitOnCtrlC:false});await client.hello();
 const values={clipboard:'',primary:''},clipboard={maxWriteBytes:1024*1024,async read({selection='clipboard'}){return values[selection]?{status:'read',representation:{mimeType:'text/plain',bytes:Buffer.from(values[selection])}}:{status:'empty'};},async writeText(text,{selection='clipboard'}={}){values[selection]=text;return {status:'written'};},async clear(){return {status:'cleared'};},async dispose(){}};
 const app=new WashApp(ui.renderer,client,()=>{},{config:fixture.connection.config},clipboard);t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await fixture.close();});
 async function until(predicate,label='pane state'){for(let n=0;n<350;n++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('Timed out '+label+'\n'+ui.captureCharFrame());}
 async function command(value){await ui.mockInput.typeText(value);ui.mockInput.pressEnter();}
 async function marker(name){await command(`printf '__PANE_%s__\\n' '${name}'`);await until(()=>app.terminal.screen().text.includes(`__PANE_${name}__`));}
 await app.connect(fixture.connection);await until(()=>app.terminal.screen().text.includes('WASH_TEST>'));
 return {fixture,client,ui,app,until,command,marker,values,node:id=>find(ui.renderer.root,id)};
}

test('nested splits and 2x2 grid run four real SSH sessions; focus, drag resize and close stay isolated',async(t)=>{
 const h=await harness(t),first=h.app.activePaneId;await h.command('WASH_PANE_ID=original');await h.marker('original');
 const second=await h.app.split('vertical');await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));assert.equal(h.app.paneCount,2);assert.equal(h.app.tabCount,1);
 await h.command('WASH_PANE_ID=right');await h.marker('right');
 await h.app.gridLayout();await h.until(()=>h.app.paneIds.every(id=>h.node(`terminal-${id}`).screen().text.includes('WASH_TEST>')));assert.equal(h.app.paneCount,4);
 const ids=h.app.paneIds;assert.equal(new Set(ids).size,4);
 for(const id of ids){h.app.focusPane(id);await h.ui.renderOnce();await delay(30);const {height,width}=h.app.terminal;await h.command(`printf '__SIZE_%s__\\n' "$(stty size)"`);await h.until(()=>h.app.terminal.screen().text.includes(`__SIZE_${height} ${width}__`),'remote dimensions for pane '+id);}
 h.app.focusPane(first);h.ui.mockInput.pressArrow('right',{meta:true});await h.until(()=>h.app.activePaneId===second,'Alt+Right focuses next pane');
 h.ui.mockInput.pressArrow('down',{meta:true});await h.until(()=>h.app.activePaneId===ids[3],'Alt+Down focuses lower pane');
 const left=h.node(`pane-${ids[2]}`);await h.ui.mockMouse.click(left.x+1,left.y);await h.until(()=>h.app.activePaneId===ids[2]);
 const vertical=collect(h.ui.renderer.root).find(node=>node.id?.startsWith('divider-')&&node.width===1&&node.height>5);assert.ok(vertical);
 const before=h.node(`terminal-${first}`).width;await h.ui.mockMouse.drag(vertical.x,vertical.y+3,vertical.x+9,vertical.y+3);
 await h.until(()=>h.node(`terminal-${first}`).width>before,'mouse divider resize');
 h.app.focusPane(first);await delay(30);await h.command(`printf '__DRAG_%s__\\n' "$(stty size)"`);await h.until(()=>h.app.terminal.screen().text.includes(`__DRAG_${h.app.terminal.height} ${h.app.terminal.width}__`),'drag reaches remote PTY');
 const close=h.node(`close-pane-${ids[3]}`);await h.ui.mockMouse.click(close.x+1,close.y);await h.until(()=>h.app.paneCount===3&&h.app.tabCount===1);
 h.app.focusPane(first);await h.command(`printf '__KEPT_%s__\\n' "$WASH_PANE_ID"`);await h.until(()=>h.app.terminal.screen().text.includes('__KEPT_original__'));await h.marker('other_pane_closed');
});

test('Vim edits in a split while another pane keeps running; switching tabs preserves the split tree',async(t)=>{
 const h=await harness(t),first=h.app.activePaneId;await h.command('vim -Nu NONE -n split-edit.txt');await h.until(()=>h.app.terminal.screen().text.includes('split-edit.txt')&&!h.app.terminal.screen().text.includes('WASH_TEST>'));
 h.ui.mockInput.pressKey('i');await h.ui.mockInput.typeText('Vim in an independent pane');await h.until(()=>h.app.terminal.screen().text.includes('Vim in an independent pane'));
 await h.app.split('horizontal',h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));const second=h.app.activePaneId;await h.marker('neighbor_alive');
 const workspace=h.app.activeTabId;await h.app.newTab(h.fixture.connection);await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));h.app.selectTab(workspace);assert.equal(h.app.paneCount,2);assert.equal(h.app.activePaneId,second);
 h.app.focusPane(first);await h.until(()=>h.app.terminal.screen().text.includes('Vim in an independent pane'));h.ui.mockInput.pressEscape();await delay(60);await h.ui.mockInput.typeText(':wq');h.ui.mockInput.pressEnter();
 await h.until(()=>h.app.terminal.screen().text.trimEnd().endsWith('WASH_TEST>'));assert.equal(await readFile(join(h.fixture.directory,'split-edit.txt'),'utf8'),'Vim in an independent pane\n');
 h.app.focusPane(second);await h.marker('vim_did_not_break_neighbor');
});

test('drag selection in an unfocused pane copies that pane and middle click never closes it',async(t)=>{
 const h=await harness(t),first=h.app.activePaneId;await h.command("printf '%s\\n' 'COPY_FROM_LEFT_PANE'");await h.until(()=>h.app.terminal.screen().lines.some(line=>line.trim()==='COPY_FROM_LEFT_PANE'));
 await h.app.split('vertical');await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));const second=h.app.activePaneId;
 const source=h.node(`terminal-${first}`),row=source.screen().lines.findIndex(line=>line.trim()==='COPY_FROM_LEFT_PANE');assert.ok(row>=0);
 await h.ui.mockMouse.drag(source.x,source.y+row,source.x+'COPY_FROM_LEFT_PANE'.length-1,source.y+row);await h.until(()=>h.values.clipboard==='COPY_FROM_LEFT_PANE','selection across a focus change');assert.equal(h.app.activePaneId,first);
 h.app.focusPane(second);h.values.primary="printf '__MIDDLE_PANE_%s__\\n' yes";const dest=h.app.terminal;await h.ui.mockMouse.click(dest.x+2,dest.y+2,1);h.ui.mockInput.pressEnter();await h.until(()=>dest.screen().text.includes('__MIDDLE_PANE_yes__'));assert.equal(h.app.paneCount,2);assert.equal(h.app.tabCount,1);
});

test('double-click pane headers and leader Z zoom/restore without reconnecting or stopping hidden SSH',async t=>{
 const h=await harness(t),first=h.app.activePaneId,firstSession=h.app.bridge.session;const second=await h.app.split('vertical');await h.until(()=>h.app.terminal.screen().text.includes('WASH_TEST>'));
 await h.command("(sleep 0.3; printf alive > zoom-background.txt; printf '__HIDDEN_%s__\\n' alive)& printf '__BG_%s__\\n' started");await h.until(()=>h.app.terminal.screen().text.includes('__BG_started__'));h.app.focusPane(first);await h.ui.flush();const pane=h.node(`terminal-${first}`),other=h.node(`terminal-${second}`),original={x:pane.x,width:pane.width};
 async function doubleHeader(id){const header=h.node(`pane-${id}`);await h.ui.mockMouse.click(header.x+2,header.y);await h.ui.mockMouse.click(header.x+2,header.y);}
 await doubleHeader(first);await h.until(()=>pane.width>original.width&&!other.visible);assert.equal(h.app.paneCount,2);assert.equal(h.app.bridge.session,firstSession);
 let background=false;for(let i=0;i<100;i++){if(await readFile(join(h.fixture.directory,'zoom-background.txt'),'utf8').then(value=>value==='alive',()=>false)){background=true;break;}await delay(10);}assert.ok(background,'hidden SSH kept running');await delay(40);await h.command(`printf '__ZOOM_SIZE_%s__\\n' "$(stty size)"`);await h.until(()=>pane.screen().text.includes(`__ZOOM_SIZE_${pane.height} ${pane.width}__`));
 await doubleHeader(first);await h.until(()=>other.visible&&pane.width===original.width&&pane.x===original.x&&other.screen().text.includes('__HIDDEN_alive__'));assert.equal(h.app.bridge.session,firstSession);
 const prefix=key=>{h.ui.mockInput.pressKey(' ',{ctrl:true});h.ui.mockInput.pressKey(key);};prefix('z');await h.until(()=>!other.visible);h.ui.mockInput.pressArrow('right',{meta:true});await h.until(()=>h.app.activePaneId===second&&other.visible&&!pane.visible);
 prefix('z');await h.until(()=>pane.visible&&other.visible&&pane.width===original.width);prefix('z');await h.until(()=>!pane.visible);await h.app.closePane(second);await h.until(()=>h.app.paneCount===1&&pane.visible);assert.equal(h.app.bridge.session,firstSession);
});
