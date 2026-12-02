import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {sftpFixture} from './sftp-fixture.mjs';
test('real OpenSSH binary SFTP lists local and remote paths with private interactive password authentication',{timeout:20000},async t=>{
 const f=await sftpFixture(t),odd=process.platform==='win32'?'café فارسی -quoted.txt':'-quoted " café فارسی.txt';await writeFile(join(f.remote,odd),'payload');await mkdir(join(f.remote,'folder'));await writeFile(join(f.local,'local.txt'),'local');
 const connection=await f.connect();assert.equal(f.attempts(),1);assert.equal(connection.prompts(),1);
 const local=await f.list(0);assert.ok(local.entries.some(e=>e.name==='local.txt'));
 const remote=await f.list(1,connection.context,connection.home);assert.ok(remote.entries.some(e=>e.name===odd));assert.equal(remote.entries[0].kind,'directory');
});

test('SFTP file operations create, rename, inspect and confirm recursive delete without following links',{timeout:20000},async t=>{
 const f=await sftpFixture(t),connection=await f.connect();let listing=await f.list(1,connection.context,connection.home);
 await f.client.files({action:'mkdir',directory:listing.directory,name:'folder café'});listing=await f.list(1,connection.context,listing.directory);let item=listing.entries.find(e=>e.name==='folder café');
 await f.client.files({action:'rename',entry:item.id,name:'renamed'});listing=await f.list(1,connection.context,listing.directory);item=listing.entries.find(e=>e.name==='renamed');
 const info=await f.client.files({action:'metadata',entry:item.id});assert.equal(info.metadata.kind,'directory');
 await assert.rejects(f.client.files({action:'delete',entries:[item.id]}),/CONFIRM_DELETE/);assert.ok((await f.list(1,connection.context,listing.directory)).entries.some(e=>e.name==='renamed'));
 listing=await f.list(1,connection.context,listing.directory);item=listing.entries.find(e=>e.name==='renamed');await f.client.files({action:'delete',entries:[item.id],confirmed:true,recursive:true});assert.ok(!(await f.list(1,connection.context,listing.directory)).entries.some(e=>e.name==='renamed'));
});
async function job(f,id,states=['completed','failed','cancelled','skipped','waiting']){await f.until(()=>f.events.some(e=>e.kind==='transfer'&&e.job.id===id&&states.includes(e.job.state)),'transfer '+id);return f.events.filter(e=>e.kind==='transfer'&&e.job.id===id).at(-1).job;}

test('real SFTP streams uploads and downloads, verifies byte equality and asks before replacing an existing file',{timeout:30000},async t=>{
 const f=await sftpFixture(t),connection=await f.connect();const {randomBytes,createHash}=await import('node:crypto'),{readFile}=await import('node:fs/promises');
 const bytes=randomBytes(12*1024*1024+29);await writeFile(join(f.local,'payload.bin'),bytes);let local=await f.list(0),remote=await f.list(1,connection.context,connection.home);
 const upload=await f.client.files({action:'enqueue',entries:[local.entries.find(e=>e.name==='payload.bin').id],destination:remote.directory});let uploaded=await job(f,upload.ids[0]);assert.equal(uploaded.state,'completed',JSON.stringify(uploaded));assert.equal(uploaded.transferred,String(bytes.length));
 assert.equal(createHash('sha256').update(await readFile(join(f.remote,'payload.bin'))).digest('hex'),createHash('sha256').update(bytes).digest('hex'));
 await writeFile(join(f.local,'payload.bin'),'KEEP ORIGINAL');local=await f.list(0);remote=await f.list(1,connection.context,remote.directory);
 const download=await f.client.files({action:'enqueue',entries:[remote.entries.find(e=>e.name==='payload.bin').id],destination:local.directory});const waiting=await job(f,download.ids[0]);assert.equal(waiting.state,'waiting');assert.equal(await readFile(join(f.local,'payload.bin'),'utf8'),'KEEP ORIGINAL');
 await f.client.files({action:'resolve',transfer:download.ids[0],decision:'rename',name:'downloaded.bin'});const downloaded=await job(f,download.ids[0],['completed','failed']);assert.equal(downloaded.state,'completed',JSON.stringify(downloaded));assert.deepEqual(await readFile(join(f.local,'downloaded.bin')),bytes);assert.equal(await readFile(join(f.local,'payload.bin'),'utf8'),'KEEP ORIGINAL');
 const again=await f.client.files({action:'enqueue',entries:[remote.entries.find(e=>e.name==='payload.bin').id],destination:local.directory});await job(f,again.ids[0]);await f.client.files({action:'resolve',transfer:again.ids[0],decision:'overwrite'});const overwritten=await job(f,again.ids[0],['completed','failed']);assert.equal(overwritten.state,'completed',JSON.stringify(overwritten));assert.deepEqual(await readFile(join(f.local,'payload.bin')),bytes);
});
