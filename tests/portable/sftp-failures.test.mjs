import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdir,readFile,open,readdir,stat,utimes,symlink,access} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {sftpFixture} from './sftp-fixture.mjs';
async function enqueue(f,entries,destination,preserve=false){return (await f.client.files({action:'enqueue',entries:entries.map(e=>e.id),destination,preserve})).ids;}
test('short SFTP reads are filled correctly and permission-denied transfer does not stop another queued file',{timeout:30000},async t=>{
 const f=await sftpFixture(t,{short_reads:true,deny:true}),connection=await f.connect();const bytes=randomBytes(200003);await writeFile(join(f.remote,'small.bin'),bytes);await mkdir(join(f.remote,'denied'));await writeFile(join(f.local,'upload.bin'),bytes);
 let local=await f.list(0),remote=await f.list(1,connection.context,connection.home);const [download]=await enqueue(f,[remote.entries.find(e=>e.name==='small.bin')],local.directory);assert.equal((await f.waitJob(download)).state,'completed');assert.deepEqual(await readFile(join(f.local,'small.bin')),bytes);
 const source=local.entries.find(e=>e.name==='upload.bin'),denied=remote.entries.find(e=>e.name==='denied');const [bad]=await enqueue(f,[source],denied.id);const [good]=await enqueue(f,[source],remote.directory);
 const failed=await f.waitJob(bad);assert.equal(failed.state,'failed',JSON.stringify(failed));assert.equal(failed.error.code,'PERMISSION_DENIED');assert.equal((await f.waitJob(good)).state,'completed');assert.deepEqual(await readFile(join(f.remote,'upload.bin')),bytes);
});
test('a lost SFTP connection fails its transfer while a second independent queued transfer succeeds',{timeout:30000},async t=>{
 const f=await sftpFixture(t,{drop_read:true}),connection=await f.connect();const bytes=randomBytes(1024*1024+31);await writeFile(join(f.remote,'drop.bin'),bytes);await writeFile(join(f.remote,'good.bin'),bytes);const local=await f.list(0),remote=await f.list(1,connection.context,connection.home);
 const ids=await enqueue(f,remote.entries,local.directory);const jobs=await Promise.all(ids.map(id=>f.waitJob(id)));assert.equal(jobs.filter(j=>j.state==='failed').length,1,JSON.stringify(jobs));assert.equal(jobs.filter(j=>j.state==='completed').length,1);assert.deepEqual(await readFile(join(f.local,'good.bin')),bytes);await assert.rejects(access(join(f.local,'drop.bin')));
});
test('Cancel stops a streamed upload without publishing a partial destination; concurrency stays at two',{timeout:30000},async t=>{
 const f=await sftpFixture(t,{delay:0.005}),connection=await f.connect();const source=await open(join(f.local,'large.bin'),'w');await source.truncate(64*1024*1024);await source.close();const local=await f.list(0),remote=await f.list(1,connection.context,connection.home);const [id]=await enqueue(f,local.entries,remote.directory);
 await f.until(()=>f.events.some(e=>e.kind==='transfer'&&e.job.id===id&&e.job.state==='transferring'&&BigInt(e.job.transferred)>0n));await f.client.files({action:'cancel',transfer:id});const cancelled=await f.waitJob(id,['cancelled','failed']);assert.equal(cancelled.state,'cancelled',JSON.stringify(cancelled));await assert.rejects(access(join(f.remote,'large.bin')));
 const partials=(await readdir(f.remote)).filter(n=>n.startsWith('.wash-part-'));if(partials.length)assert.ok(cancelled.partial,'a retained partial must be explicitly reported');
 const active=new Map();for(const event of f.events){if(event.kind==='transfer'){active.set(event.job.id,event.job.state);assert.ok([...active.values()].filter(s=>['preparing','transferring','verifying','cancelling'].includes(s)).length<=2);}}
});
test('folder copy skips symlinks visibly, preserves requested metadata and never merges existing directories',{timeout:30000},async t=>{
 const f=await sftpFixture(t),connection=await f.connect();await mkdir(join(f.local,'folder'));await writeFile(join(f.local,'folder','file.txt'),'content');await utimes(join(f.local,'folder','file.txt'),1234567890,1234567890);let linked=false;
 if(process.platform!=='win32'){await writeFile(join(f.local,'outside.txt'),'outside');await symlink('../outside.txt',join(f.local,'folder','link'));linked=true;}
 await mkdir(join(f.remote,'folder'));await writeFile(join(f.remote,'folder','keep.txt'),'keep');const local=await f.list(0),remote=await f.list(1,connection.context,connection.home);const [id]=await enqueue(f,[local.entries.find(e=>e.name==='folder')],remote.directory,true);const waiting=await f.waitJob(id);assert.equal(waiting.state,'waiting');assert.equal(waiting.can_overwrite,false);
 await assert.rejects(f.client.files({action:'resolve',transfer:id,decision:'overwrite'}),/DIRECTORY_EXISTS/);await f.client.files({action:'resolve',transfer:id,decision:'rename',name:'new-folder'});const done=await f.waitJob(id,['completed','failed']);assert.equal(done.state,'completed',JSON.stringify(done));assert.equal(await readFile(join(f.remote,'folder','keep.txt'),'utf8'),'keep');assert.equal(await readFile(join(f.remote,'new-folder','file.txt'),'utf8'),'content');assert.equal(Math.floor((await stat(join(f.remote,'new-folder','file.txt'))).mtimeMs/1000),1234567890);if(linked){assert.equal(done.warning_count,1);assert.match(done.warnings[0],/symbolic link/);await assert.rejects(access(join(f.remote,'new-folder','link')));}
});
test('collision waiting releases its worker and Skip preserves the destination',{timeout:20000},async t=>{
 const f=await sftpFixture(t),connection=await f.connect();for(const n of ['one','two'])await writeFile(join(f.local,n),n);await writeFile(join(f.remote,'one'),'keep');const local=await f.list(0),remote=await f.list(1,connection.context,connection.home);const ids=await enqueue(f,local.entries,remote.directory);const first=ids[local.entries.findIndex(e=>e.name==='one')],second=ids[local.entries.findIndex(e=>e.name==='two')];assert.equal((await f.waitJob(first)).state,'waiting');assert.equal((await f.waitJob(second)).state,'completed');await f.client.files({action:'resolve',transfer:first,decision:'skip'});assert.equal((await f.waitJob(first,['skipped'])).state,'skipped');assert.equal(await readFile(join(f.remote,'one'),'utf8'),'keep');
});
test('unsafe server directory components are rejected before exposing path handles',{timeout:15000},async t=>{
 const f=await sftpFixture(t,{virtual_name:'../outside'}),connection=await f.connect();await assert.rejects(f.list(1,connection.context,connection.home),/INVALID_NAME/);
});
test('Windows reports a remote filename that cannot be represented locally without stopping another job',{skip:process.platform!=='win32',timeout:20000},async t=>{
 const f=await sftpFixture(t,{virtual_name:'bad:name.txt'}),connection=await f.connect();await writeFile(join(f.remote,'good.txt'),'good');const local=await f.list(0),remote=await f.list(1,connection.context,connection.home);const ids=await enqueue(f,remote.entries,local.directory);const jobs=await Promise.all(ids.map(id=>f.waitJob(id)));assert.ok(jobs.some(j=>j.state==='failed'&&j.error.code==='INVALID_NAME'));assert.ok(jobs.some(j=>j.state==='completed'));assert.equal(await readFile(join(f.local,'good.txt'),'utf8'),'good');
});
test('three uploads use two workers; queued cancellation and retry retain independent outcomes',{timeout:30000},async t=>{
 const f=await sftpFixture(t,{delay:0.01}),connection=await f.connect();for(const name of ['a.bin','b.bin','c.bin']){const file=await open(join(f.local,name),'w');await file.truncate(24*1024*1024);await file.close();}
 const local=await f.list(0),remote=await f.list(1,connection.context,connection.home),ids=await enqueue(f,local.entries,remote.directory);
 await f.until(()=>{const jobs=new Map();for(const e of f.events)if(e.kind==='transfer')jobs.set(e.job.id,e.job);return [...jobs.values()].filter(j=>j.state==='transferring').length===2&&jobs.get(ids[2])?.state==='queued';});
 await f.client.files({action:'cancel',transfer:ids[2]});assert.equal((await f.waitJob(ids[2])).state,'cancelled');await assert.rejects(access(join(f.remote,'c.bin')));
 for(const id of ids.slice(0,2))await f.client.files({action:'cancel',transfer:id});for(const id of ids)assert.equal((await f.waitJob(id)).state,'cancelled');
 const retried=await f.client.files({action:'retry',transfer:ids[2]});assert.notEqual(retried.ids[0],ids[2]);await f.client.files({action:'cancel',transfer:retried.ids[0]});assert.equal((await f.waitJob(retried.ids[0])).state,'cancelled');
});
test('Retry recovers a transfer after the server drops its first connection',{timeout:20000},async t=>{
 const f=await sftpFixture(t,{drop_read:true}),connection=await f.connect();await writeFile(join(f.remote,'drop.bin'),'recovered');const local=await f.list(0),remote=await f.list(1,connection.context,connection.home),[id]=await enqueue(f,remote.entries,local.directory);assert.equal((await f.waitJob(id)).state,'failed');const reply=await f.client.files({action:'retry',transfer:id});assert.equal((await f.waitJob(reply.ids[0])).state,'completed');assert.equal(await readFile(join(f.local,'drop.bin'),'utf8'),'recovered');
});
