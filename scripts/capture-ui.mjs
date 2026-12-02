// Capture the actual native framebuffer; no illustrated terminal or production data.
import {writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../packages/tui/dist/ipc/client.js';
import {WashApp} from '../packages/tui/dist/app.js';
import {enginePath,sshFixture} from '../tests/integration/ssh-fixture.mjs';
import {sftpFixture} from '../tests/portable/sftp-fixture.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const name=process.argv[2]??'welcome',width=Number(process.argv[3]??110),height=Number(process.argv[4]??32);
const captureConfig=await mkdtemp(join(tmpdir(),'wash-capture-config-'));
const client=new EngineClient(enginePath,{env:{...process.env,WASH_CONFIG_DIR:captureConfig}});await client.hello();
const ui=await createTestRenderer({width,height,kittyKeyboard:true,exitOnCtrlC:false});
const clipboard={maxWriteBytes:1048576,async read(){return name.startsWith('clipboard')?{status:'failed',error:new Error('EACCES: clipboard permission denied')}:{status:'empty'};},async writeText(){return {status:'written'};},async dispose(){}};
const app=new WashApp(ui.renderer,client,()=>{},{},clipboard);
let fixture;
try{
 if(name.startsWith('files')){
  const cleanups=[];const f=await sftpFixture({after:fn=>cleanups.push(fn)});fixture={async close(){for(const cleanup of cleanups)await cleanup();}};
  await mkdir(join(f.local,'configs'));await writeFile(join(f.local,'configs','app.conf'),'# private QA configuration\n');await writeFile(join(f.local,'release-notes.txt'),'SFTP acceptance fixture\n');await writeFile(join(f.local,'archive.bin'),Buffer.alloc(4*1024*1024));await writeFile(join(f.remote,'release-notes.txt'),'keep existing version\n');await mkdir(join(f.remote,'uploads'));
  await app.files.model.load(app.files.model.local,undefined,f.local);
  // The capture uses the application's own engine, not the fixture's engine IDs.
  client.on('files',event=>{if(event.kind==='auth')void client.files({action:'auth_reply',prompt:event.prompt,answer:f.password});});
  await app.files.model.connect({target:'sftp-fixture',config:f.config,auth:'password'});
  for(let n=0;n<400&&!app.files.model.remote.listing;n++)await delay(10);
  if(!app.files.model.remote.listing)throw new Error('SFTP capture did not connect.');
  app.openFiles();await app.files.model.load(app.files.model.local,undefined,f.local);await app.files.model.transfer(app.files.model.local,app.files.model.local.entries.filter(e=>e.kind==='file'));
  for(let n=0;n<400;n++){await ui.renderOnce();if([...app.files.model.jobs.values()].some(j=>j.state==='completed')&&[...app.files.model.jobs.values()].some(j=>j.state==='waiting'))break;await delay(10);}
  await app.files.model.refresh();
 }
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
