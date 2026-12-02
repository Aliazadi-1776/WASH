import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {chooseRelease,compare,download,request,type Release} from './releases.js';
const bytes=Buffer.from('real download bytes ✓');
const item=(version='0.8.0',extra:Record<string,unknown>={})=>({tag_name:`v${version}`,draft:false,prerelease:true,assets:[{name:`WASH-v${version}-linux-x64.tar.gz`,state:'uploaded',size:bytes.length,digest:'sha256:'+createHash('sha256').update(bytes).digest('hex'),browser_download_url:`https://github.com/Aliazadi-1776/WASH/releases/download/v${version}/WASH-v${version}-linux-x64.tar.gz`}],...extra});
test('updater chooses numeric newer complete releases and validates repository, digest, channel and version',()=>{
 assert.equal(compare('0.10.0','0.9.9'),1);assert.equal(compare('1.0.0','1.0.0'),0);
 const selected=chooseRelease([item('0.8.0'),item('0.10.0'),item('0.9.0')],'0.7.0','bundle');assert.equal(selected?.version,'0.10.0');
 assert.equal(chooseRelease([item('0.8.0',{draft:true})],'0.7.0','bundle'),undefined);
 assert.equal(chooseRelease([item('2.0.0')],'1.0.0','bundle'),undefined);
 for(const field of [{digest:null},{browser_download_url:'https://evil.example/x'},{state:'new'},{size:400*1024*1024}]){const data=item();Object.assign(data.assets[0]!,field);assert.equal(chooseRelease([data],'0.7.0','bundle'),undefined);}
 assert.throws(()=>compare('0.7.0;whoami','1.0.0'));assert.throws(()=>chooseRelease({},'0.7.0','bundle'));
});
test('updater allows only HTTPS GitHub release redirects; refuses local URLs and downgrade redirects',async()=>{
 const calls:string[]=[];const fake:typeof fetch=async input=>{calls.push(String(input));return calls.length===1?new Response(null,{status:302,headers:{location:'https://release-assets.githubusercontent.com/github-production-release-asset/x'}}):new Response(bytes);};
 const response=await request('https://github.com/Aliazadi-1776/WASH/releases/download/v0.8.0/x',new AbortController().signal,fake);assert.equal(await response.text(),bytes.toString());assert.equal(calls.length,2);
 for(const url of ['http://github.com/x','https://github.com/other/repo/releases/download/v1/x','https://localhost/x','https://github.com:444/Aliazadi-1776/WASH/releases/download/v1/x'])await assert.rejects(request(url,new AbortController().signal,fake),/Untrusted/);
 await assert.rejects(request('https://github.com/Aliazadi-1776/WASH/releases/download/v0.8.0/x',new AbortController().signal,async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/x'}})),/Untrusted/);
});
test('download verifies exact bytes, removes partial failures and never publishes corrupt or oversized artifacts',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'wash-update-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const release=chooseRelease([item()],'0.7.0','bundle') as Release;
 const file=await download(release,directory,new AbortController().signal,()=>{},async()=>new Response(bytes));assert.deepEqual(await readFile(file),bytes);
 for(const bad of [Buffer.from('corrupt'),Buffer.alloc(bytes.length+1),Buffer.alloc(bytes.length)])await assert.rejects(download(release,directory,new AbortController().signal,()=>{},async()=>new Response(bad)),/size|checksum/);
 assert.deepEqual(await readdir(directory),[release.name]);assert.deepEqual(await readFile(file),bytes);
 const controller=new AbortController();controller.abort();await assert.rejects(download(release,directory,controller.signal,()=>{},async(_url,signal)=>{signal.throwIfAborted();return new Response(bytes);}));assert.deepEqual(await readdir(directory),[release.name]);
});
