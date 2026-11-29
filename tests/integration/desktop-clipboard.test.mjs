import test from 'node:test';
import assert from 'node:assert/strict';
import {createHostClipboard} from '@opentui/core';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {enginePath} from './ssh-fixture.mjs';

test('native desktop CLIPBOARD and PRIMARY round trips, preserving existing user text',async()=>{
  const owner=createHostClipboard({timeoutMs:2000,maxReadBytes:1024*1024,maxWriteBytes:1024*1024});
  const reader=createHostClipboard({timeoutMs:2000,maxReadBytes:1024*1024,maxWriteBytes:1024*1024});
  const originals=new Map(),markers=new Map();
  const read=(selection)=>reader.read({selection,preferredTypes:['text/plain']});
  const decode=(r)=>r.status==='read'?Buffer.from(r.representation.bytes).toString():null;
  try {
    for(const selection of ['clipboard','primary']) {
      const original=await read(selection);assert.ok(original.status==='read'||original.status==='empty',`Desktop ${selection} unavailable: ${original.status}`);
      originals.set(selection,decode(original));const marker=`WASH clipboard verification ${process.pid} ${selection} café فارسی\nsecond line`;
      markers.set(selection,marker);assert.equal((await owner.writeText(marker,{selection})).status,'written');
      assert.equal(decode(await read(selection)),marker);
    }
  } finally {
    for(const [selection,original] of originals) {
      // Do not overwrite something the user copied during this short test.
      if(decode(await read(selection))===markers.get(selection)) {
        if(original===null)await owner.clear({selection});else await owner.writeText(original,{selection});
      }
    }
    await reader.dispose();await owner.dispose();
  }
});

test('the actual WASH Paste and middle-click paths read the desktop clipboard',async t=>{
 const service=createHostClipboard({timeoutMs:2000,maxReadBytes:1048576,maxWriteBytes:1048576});
 const originals=new Map(),markers=new Map();const decode=r=>r.status==='read'?Buffer.from(r.representation.bytes).toString():null;
 const read=selection=>service.read({selection,preferredTypes:['text/plain']});
 const client=new EngineClient(enginePath);await client.hello();const ui=await createTestRenderer({width:110,height:32,kittyKeyboard:true,exitOnCtrlC:false});
 const app=new WashApp(ui.renderer,client,()=>{});t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await service.dispose();});
 try{
  for(const selection of ['clipboard','primary']){const original=await read(selection);assert.ok(['read','empty'].includes(original.status));originals.set(selection,decode(original));const marker=`WASH real paste ${process.pid} ${selection} café فارسی`;markers.set(selection,marker);assert.equal((await service.writeText(marker,{selection})).status,'written');}
  await ui.flush();const input=ui.renderer.root.findDescendantById('connection-field-0');
  await app.clipboard.paste();await ui.flush();assert.equal(input.value,markers.get('clipboard'),'production controller must use valid MIME essences');
  input.value='';await ui.mockMouse.click(input.x+1,input.y,1);for(let i=0;i<100&&input.value!==markers.get('primary');i++){await ui.renderOnce();await new Promise(r=>setTimeout(r,10));}assert.equal(input.value,markers.get('primary'));
  input.value='';const copied=`WASH keyboard copy ${process.pid}`;await ui.mockInput.typeText(copied);for(let i=0;i<copied.length;i++)ui.mockInput.pressArrow('left',{shift:true});await ui.flush();
  assert.equal(input.getSelectedText(),copied,'keyboard selection before the leader');
  ui.mockInput.pressKey(' ',{ctrl:true});assert.equal(input.getSelectedText(),copied,'leader must preserve selection');ui.mockInput.pressKey('c');for(let i=0;i<100&&decode(await read('clipboard'))!==copied;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(decode(await read('clipboard')),copied);markers.set('clipboard',copied);
 }finally{
  for(const [selection,original]of originals){if(decode(await read(selection))===markers.get(selection)){if(original===null)await service.clear({selection});else await service.writeText(original,{selection});}}
 }
});
