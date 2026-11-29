import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {enginePath} from './ssh-fixture.mjs';

async function setup(t,read){
 const client=new EngineClient(enginePath);await client.hello();const ui=await createTestRenderer({width:80,height:24,kittyKeyboard:true,exitOnCtrlC:false});
 const host={maxWriteBytes:1048576,read,async writeText(){return {status:'written'};},async dispose(){}};
 const app=new WashApp(ui.renderer,client,()=>{},{},host);
 t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();});
 const node=id=>ui.renderer.root.findDescendantById(id);
 async function until(predicate){for(let i=0;i<100;i++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error(ui.captureCharFrame());}
 return {ui,app,node,until};
}
test('denied clipboard offers real retry, blocks underlying input and restores the original field',async t=>{
 let allowed=false,reads=0;const h=await setup(t,async options=>{reads++;assert.deepEqual(options.preferredTypes,['text/plain']);return allowed?{status:'read',representation:{mimeType:'text/plain',bytes:Buffer.from('approved paste')}}:{status:'failed',error:new Error('EACCES: clipboard permission denied')};});
 h.ui.mockInput.pressKey(' ',{ctrl:true});h.ui.mockInput.pressKey('v');await h.until(()=>h.node('clipboard-access').visible&&h.ui.captureCharFrame().includes('denied clipboard access'));
 assert.match(h.ui.captureCharFrame(),/denied clipboard access/);assert.equal(h.node('connection-field-0').value,'');
 await h.ui.mockInput.typeText('z');assert.equal(h.node('connection-field-0').value,'');
 h.ui.mockInput.pressKey('r');await h.until(()=>reads===2&&h.ui.captureCharFrame().includes('denied clipboard access'));
 allowed=true;h.ui.mockInput.pressKey('r');await h.until(()=>!h.node('clipboard-access').visible&&h.node('connection-field-0').value==='approved paste');assert.ok(h.node('connection-field-0').focused);
});
test('an asynchronous clipboard read cannot paste into a different field after focus changes',async t=>{
 let finish;const h=await setup(t,()=>new Promise(resolve=>{finish=resolve;}));
 const pending=h.app.clipboard.paste();h.node('connection-field-1').focus();finish({status:'read',representation:{mimeType:'text/plain',bytes:Buffer.from('wrong destination')}});await pending;await h.ui.flush();
 assert.equal(h.node('connection-field-0').value,'');assert.equal(h.node('connection-field-1').value,'');assert.match(h.ui.captureCharFrame(),/focus changed/);
});
