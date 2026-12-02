import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile,mkdir,symlink,access} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {sftpFixture} from './sftp-fixture.mjs';
test('SFTP refuses missing subsystem and cancelled authentication with explicit errors',{timeout:20000},async t=>{
 const unavailable=await sftpFixture(t,{no_sftp:true});await assert.rejects(unavailable.connect(),/SFTP connection closed|subsystem request failed/);
 const cancelled=await sftpFixture(t);await assert.rejects(cancelled.connect(false),/Permission denied/);assert.ok(cancelled.events.some(e=>e.kind==='auth'));
});
test('first-use host key displays SHA256 fingerprint, requires explicit approval and saves OpenSSH trust',{timeout:20000},async t=>{
 const f=await sftpFixture(t,{auto_answer:false});await writeFile(f.known,'');await writeFile(f.config,f.source.replace('StrictHostKeyChecking yes','StrictHostKeyChecking ask'));
 let confirmations=0;f.client.on('files',event=>{if(event.kind==='auth'){if(event.input==='confirm'){confirmations++;assert.match(event.text,/SHA256:/);assert.match(event.text,/127\.0\.0\.1/);}void f.client.files({action:'auth_reply',prompt:event.prompt,answer:event.input==='confirm'?'yes':f.password});}});
 await f.connect();assert.equal(confirmations,1);assert.match(await readFile(f.known,'utf8'),/ssh-ed25519/);
});
test('changed host key is refused before a saved password or authentication answer is sent',{timeout:20000},async t=>{
 const f=await sftpFixture(t),other=await sftpFixture(t);const wrong=(await readFile(other.known,'utf8')).split(' ').slice(1).join(' ');const address=(await readFile(f.known,'utf8')).split(' ')[0];await writeFile(f.known,address+' '+wrong);await assert.rejects(f.connect(),/HOST IDENTIFICATION HAS CHANGED|Host key verification failed/);assert.equal(f.attempts(),0);assert.equal(f.events.filter(e=>e.kind==='auth').length,0);
});
test('Windows SFTP reuses endpoint-bound Credential Manager password without prompting',{skip:process.platform!=='win32',timeout:20000},async t=>{
 const f=await sftpFixture(t,{auto_answer:false}),profile={id:'sftp-test-'+randomBytes(12).toString('hex'),name:'SFTP test',target:'sftp-fixture',config:f.config,auth:'password',favorite:false,group:''};const result=await f.client.saveProfile(profile,f.password);const saved=result.profiles[0];await f.connect(true,{credential:saved.credential});assert.equal(f.events.filter(e=>e.kind==='auth').length,0);assert.equal(f.attempts(),1);
});
test('opaque SFTP paths preserve newline, invalid UTF-8, quotes, backslashes and leading dash through copy and deletion',{skip:process.platform==='win32',timeout:20000},async t=>{
 const f=await sftpFixture(t),names=[Buffer.from('-leading " name'),Buffer.from('line\nbreak'),Buffer.from('slash\\literal'),Buffer.from([98,97,100,255]),Buffer.concat([Buffer.alloc(200,1),Buffer.from('-full-name-tail')])];for(const name of names)await writeFile(Buffer.concat([Buffer.from(f.remote+'/'),name]),name);
 const connection=await f.connect(),local=await f.list(0),remote=await f.list(1,connection.context,connection.home);assert.ok(remote.entries.some(e=>e.name.includes('\\n')));assert.ok(remote.entries.some(e=>e.name.includes('\\xff')));assert.ok(remote.entries.some(e=>e.name.length>512&&e.name.endsWith('-full-name-tail')));
 const queued=await f.client.files({action:'enqueue',entries:remote.entries.map(e=>e.id),destination:local.directory});for(const id of queued.ids)assert.equal((await f.waitJob(id)).state,'completed');for(const name of names)assert.deepEqual(await readFile(Buffer.concat([Buffer.from(f.local+'/'),name])),name);
 await f.client.files({action:'delete',entries:remote.entries.map(e=>e.id),confirmed:true,recursive:true});assert.equal((await f.list(1,connection.context,connection.home)).entries.length,0);
});
test('recursive local and remote deletion removes links while preserving their external targets',{skip:process.platform==='win32',timeout:20000},async t=>{
 const f=await sftpFixture(t),connection=await f.connect();for(const base of [f.local,f.remote]){await writeFile(join(base,'outside'),'keep');await mkdir(join(base,'folder'));await symlink('../outside',join(base,'folder','link'));}
 for(const [panel,context,directory]of [[0,undefined,undefined],[1,connection.context,connection.home]]){const listing=await f.list(panel,context,directory),folder=listing.entries.find(e=>e.name==='folder');await f.client.files({action:'delete',entries:[folder.id],confirmed:true,recursive:true});}
 for(const base of [f.local,f.remote]){assert.equal(await readFile(join(base,'outside'),'utf8'),'keep');await assert.rejects(access(join(base,'folder')));}
});
test('directory pagination preserves all rows and refresh invalidates old selection IDs',{timeout:20000},async t=>{
 const f=await sftpFixture(t),connection=await f.connect();await Promise.all(Array.from({length:457},(_,i)=>writeFile(join(f.remote,'file-'+String(i).padStart(4,'0')),'')));const before=await f.list(1,connection.context,connection.home);assert.equal(before.entries.length,457);assert.equal(new Set(before.entries.map(e=>e.id)).size,457);await f.list(1,connection.context,connection.home);await assert.rejects(f.client.files({action:'metadata',entry:before.entries[0].id}),/STALE_SELECTION/);
});

test('oversized filename display fails explicitly while engine and local files remain usable',{timeout:15000},async t=>{
 const f=await sftpFixture(t,{virtual_name:'\u0001'.repeat(3500)}),connection=await f.connect();await assert.rejects(f.list(1,connection.context,connection.home),/DIRECTORY_LIMIT/);await f.client.hello();assert.equal((await f.list(0)).entries.length,0);
});
