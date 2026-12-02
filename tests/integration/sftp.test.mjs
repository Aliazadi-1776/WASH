import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createTestRenderer} from '@opentui/core/testing';
import {EngineClient} from '../../packages/tui/dist/ipc/client.js';
import {WashApp} from '../../packages/tui/dist/app.js';
import {sshFixture,enginePath} from './ssh-fixture.mjs';
import {secretFixture} from './secret-fixture.mjs';
import {sftpFixture} from '../portable/sftp-fixture.mjs';
test('real OpenSSH internal-sftp streams both directions while an independent PTY session stays interactive',{timeout:45000},async t=>{
 const fixture=await sshFixture({sftp:true}),config=await mkdtemp(join(tmpdir(),'wash-files-key-'));const client=new EngineClient(enginePath,{env:{...process.env,WASH_CONFIG_DIR:config}});await client.hello();
 const ui=await createTestRenderer({width:110,height:34,kittyKeyboard:true,exitOnCtrlC:false}),app=new WashApp(ui.renderer,client,()=>{});t.after(async()=>{await app.dispose();await client.shutdown();await ui.dispose();await fixture.close();await rm(config,{recursive:true,force:true});});
 const until=async predicate=>{for(let n=0;n<800;n++){await ui.renderOnce();if(predicate())return;await delay(10);}throw new Error('OpenSSH SFTP / PTY did not settle: '+app.files.model.remote.error+' '+fixture.log()+'\n'+ui.captureCharFrame());};
 const local=join(fixture.directory,'local'),remote=join(fixture.directory,'remote');await mkdir(local);await mkdir(remote);const data=randomBytes(8*1024*1024+71);await writeFile(join(local,'real.bin'),data);
 await app.connect(fixture.connection);await until(()=>app.terminal.screen().text.includes('WASH_TEST>'));const session=app.bridge.session;await app.files.model.load(app.files.model.local,undefined,local);await app.files.model.connect({target:'wash-sftp',config:fixture.connection.config,auth:'auto'});await until(()=>!!app.files.model.remote.listing);app.openFiles();await app.files.model.load(app.files.model.remote,undefined,remote);
 await app.files.model.transfer(app.files.model.local,app.files.model.local.entries);await until(()=>[...app.files.model.jobs.values()].some(j=>j.state==='completed'));assert.equal(createHash('sha256').update(await readFile(join(remote,'real.bin'))).digest('hex'),createHash('sha256').update(data).digest('hex'));
 app.files.hide();assert.equal(app.bridge.session,session);await ui.mockInput.typeText("printf '__FILES_%s__\\n' alive");ui.mockInput.pressEnter();await until(()=>app.terminal.screen().text.includes('__FILES_alive__'));
 app.openFiles();await app.files.model.load(app.files.model.local,undefined,join(fixture.directory,'home'));await app.files.model.load(app.files.model.remote,undefined,remote);await app.files.model.transfer(app.files.model.remote,app.files.model.remote.entries);await until(()=>[...app.files.model.jobs.values()].filter(j=>j.state==='completed').length===2);assert.deepEqual(await readFile(join(fixture.directory,'home','real.bin')),data);
});
test('Linux SFTP uses an endpoint-bound password from a private encrypted keyring without a UI prompt',{timeout:25000},async t=>{
 const cleanups=[];const vault=await secretFixture({after:fn=>cleanups.push(fn)}),f=await sftpFixture(t,{env:vault.env,auto_answer:false});t.after(async()=>{for(const cleanup of cleanups)await cleanup();});const profile={id:'sftp-test-'+randomBytes(12).toString('hex'),name:'SFTP test',target:'sftp-fixture',config:f.config,auth:'password',favorite:false,group:''};const result=await f.client.saveProfile(profile,f.password);await f.connect(true,{credential:result.profiles[0].credential});assert.equal(f.events.filter(e=>e.kind==='auth').length,0);assert.equal(f.attempts(),1);
});
