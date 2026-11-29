// Capture the actual native framebuffer; no illustrated terminal or production data.
import {writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../packages/tui/dist/ipc/client.js';
import {WashApp} from '../packages/tui/dist/app.js';
import {enginePath,sshFixture} from '../tests/integration/ssh-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const name=process.argv[2]??'welcome',width=Number(process.argv[3]??110),height=Number(process.argv[4]??32);
const captureConfig=await mkdtemp(join(tmpdir(),'wash-capture-config-'));
const client=new EngineClient(enginePath,{env:{...process.env,WASH_CONFIG_DIR:captureConfig}});await client.hello();
const ui=await createTestRenderer({width,height,kittyKeyboard:true,exitOnCtrlC:false});
const clipboard={maxWriteBytes:1048576,async read(){return name.startsWith('clipboard')?{status:'failed',error:new Error('EACCES: clipboard permission denied')}:{status:'empty'};},async writeText(){return {status:'written'};},async dispose(){}};
const app=new WashApp(ui.renderer,client,()=>{},{},clipboard);
let fixture;
try{
 if(name.startsWith('workspace')){
  fixture=await sshFixture();await app.connect(fixture.connection);if(!name.includes("sidebar")&&!name.includes('saved-picker'))await app.gridLayout();
  const terminal=id=>ui.renderer.root.findDescendantById(`terminal-${id}`);
  // Native captures must wait for actual remote prompts, not only process creation.
  let ready=false;
  for(let i=0;i<300;i++){await ui.renderOnce();if(app.paneIds.every(id=>terminal(id)?.screen().text.includes('WASH_TEST>'))){ready=true;break;}await delay(10);}
  if(!ready)throw new Error('Loopback SSH panes did not become ready.');
 }
 if(name.includes('sidebar'))app.library.showServers();
 if(name.includes('saved-picker')){await client.saveProfile({...fixture.connection,id:'capture-local',name:'Local SSH verification',group:'Local',favorite:false,auth:'auto'});await app.initialize();await app.split('vertical',null);ui.mockInput.pressKey('F4');}
 if(name.startsWith('password-editor')){app.library.add();app.library.editor.password.insertText('synthetic capture only');}
 if(name.includes('zoomed')){ui.mockInput.pressKey(' ',{ctrl:true});ui.mockInput.pressKey('z');}
 if(name.startsWith('clipboard'))await app.clipboard.paste();
 if(name.startsWith('commands'))ui.mockInput.pressKey('p',{ctrl:true,shift:true});
 await ui.flush();await mkdir(new URL('../test-results/visual/',import.meta.url),{recursive:true});
 await writeFile(new URL(`../test-results/visual/${name}.json`,import.meta.url),JSON.stringify(ui.captureSpans()));
 await writeFile(new URL(`../test-results/visual/${name}.txt`,import.meta.url),ui.captureCharFrame());
 console.log(ui.captureCharFrame());
}finally{await app.dispose();await client.shutdown();await ui.dispose();await fixture?.close();await rm(captureConfig,{recursive:true,force:true});}
