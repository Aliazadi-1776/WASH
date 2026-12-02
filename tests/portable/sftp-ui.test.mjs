import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile,mkdir,access} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {WashApp} from '../../packages/tui/dist/app.js';
import {sftpFixture} from './sftp-fixture.mjs';
async function harness(t,options={}){
 const f=await sftpFixture(t,options),ui=await createTestRenderer({width:100,height:32,kittyKeyboard:true,exitOnCtrlC:false});
 const app=new WashApp(ui.renderer,f.client,()=>{});t.after(async()=>{await app.dispose();await ui.dispose();});await app.initialize();
 const node=id=>ui.renderer.root.findDescendantById(id);
 async function until(predicate,label='files UI'){for(let n=0;n<600;n++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error(label+'\n'+ui.captureCharFrame());}
 await app.files.model.load(app.files.model.local,undefined,f.local);
 const key=(name,modifiers)=>ui.mockInput.pressKey(({return:'RETURN',tab:'TAB',escape:'ESCAPE',backspace:'BACKSPACE',space:' '})[name]??name,modifiers);
 const open=()=>{key('F12');key('f');};
 return {...f,app,ui,node,until,key,open};
}
test('real file workspace: keyboard navigation, transfer, collision choices, CRUD, queue and return to terminal',{timeout:45000},async t=>{
 const h=await harness(t);await writeFile(join(h.local,'upload.txt'),'actual content');await mkdir(join(h.local,'folder'));await writeFile(join(h.remote,'upload.txt'),'keep');
 const connection=await h.connect();h.open();await h.app.files.model.load(h.app.files.model.local);h.app.files.model.remote.context=connection.context;await h.app.files.model.load(h.app.files.model.remote,connection.home);await h.until(()=>h.node('files-workspace').visible);
 const left=h.app.files.panes[0].list;left.setSelectedIndex(left.options.findIndex(o=>o.name.includes('upload.txt')));h.key('F5');await h.until(()=>[...h.app.files.model.jobs.values()].some(j=>j.state==='waiting'));
 assert.equal(await readFile(join(h.remote,'upload.txt'),'utf8'),'keep');h.key('F9');h.key('return');await h.until(()=>h.node('files-dialog').visible);assert.match(h.ui.captureCharFrame(),/Destination already exists/);await h.ui.mockInput.typeText('new-name.txt');h.key('return');await h.until(()=>[...h.app.files.model.jobs.values()].some(j=>j.state==='completed'));assert.equal(await readFile(join(h.remote,'new-name.txt'),'utf8'),'actual content');
 h.key('tab');assert.ok(h.app.files.panes[1].list.focused);h.key('F7');await h.ui.mockInput.typeText('made here');h.key('return');await h.until(()=>h.app.files.model.remote.entries.some(e=>e.name==='made here'));
 const right=h.app.files.panes[1].list;right.setSelectedIndex(right.options.findIndex(o=>o.name.includes('made here')));h.key('F6');h.node('files-dialog-input').value='renamed';h.key('return');await h.until(()=>h.app.files.model.remote.entries.some(e=>e.name==='renamed'));
 right.setSelectedIndex(right.options.findIndex(o=>o.name.includes('renamed')));h.key('F8');h.key('return');await h.until(()=>!h.node('files-dialog').visible);await access(join(h.remote,'renamed'));h.key('F8');h.key('d');await h.until(()=>!h.app.files.model.remote.entries.some(e=>e.name==='renamed'));await assert.rejects(access(join(h.remote,'renamed')));
 h.key('F10');await h.until(()=>!h.app.files.visible);assert.ok(h.node('connection-form').visible);
});
test('SFTP password dialog masks paste, clears secret, and hidden files never capture shell keys',{timeout:20000},async t=>{
 const h=await harness(t,{auto_answer:false});h.open();await h.app.files.model.connect({target:'sftp-fixture',config:h.config,auth:'password'});await h.until(()=>h.node('files-auth').visible);assert.equal(h.node('files-auth-secret').secret(),'');await h.ui.mockInput.pasteBracketedText(h.password);assert.ok(!h.ui.captureCharFrame().includes(h.password));h.key('return');await h.until(()=>!!h.app.files.model.remote.listing);assert.equal(h.node('files-auth-secret').secret(),'');assert.equal(h.node('files-auth').visible,false);
 h.key('F10');await h.until(()=>!h.app.files.visible);h.key('f');assert.equal(h.app.files.visible,false);
});
test('80x24 files: mouse double click, selection, filter, history, swapping and saved-server picker',{timeout:20000},async t=>{
 const h=await harness(t);await mkdir(join(h.local,'folder'));await writeFile(join(h.local,'alpha.txt'),'alpha');await writeFile(join(h.local,'beta.txt'),'beta');await h.app.files.model.load(h.app.files.model.local);h.ui.renderer.resize(80,24);h.open();await h.ui.renderOnce();
 const pane=h.app.files.panes[0],list=pane.list;list.setSelectedIndex(list.options.findIndex(o=>o.name.includes('folder/')));await h.ui.renderOnce();const selected=list.getSelectedIndex(),offset=Math.max(0,Math.min(selected-Math.floor(list.height/2),list.options.length-list.height)),y=list.y+selected-offset;await h.ui.mockMouse.click(list.x+4,y);await h.ui.mockMouse.click(list.x+4,y);await h.until(()=>h.app.files.model.local.listing.path.endsWith('folder'));
 h.key('backspace');await h.until(()=>h.app.files.model.local.entries.some(e=>e.name==='alpha.txt'));h.key('f',{ctrl:true});await h.ui.mockInput.typeText('alpha');await h.ui.renderOnce();assert.equal(list.options.length,2);h.key('return');list.setSelectedIndex(1);h.key('space');assert.equal(h.app.files.model.local.marked.size,1);
 h.key('s');await h.until(()=>h.app.files.model.panels[1].location==='local'&&!h.app.files.model.local.busy);await h.client.saveProfile({id:'sftp-ui-test',name:'Saved SFTP server',target:'sftp-fixture',config:h.config,auth:'password',favorite:false,group:''});await h.app.initialize();h.key('F4');await h.until(()=>h.node('command-picker').visible);assert.match(h.ui.captureCharFrame(),/SFTP/);h.key('return');await h.until(()=>!!h.app.files.model.remote.listing);assert.ok(h.app.files.visible);assert.equal(h.app.files.model.label(h.app.files.model.remote.context),'sftp-fixture');
});
