import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {UpdateService,type UpdateIO} from './service.js';
import type {Release} from './releases.js';
const release:Release={version:'0.8.0',name:'WASH-v0.8.0-linux-x64.tar.gz',url:'https://github.com/Aliazadi-1776/WASH/releases/download/v0.8.0/WASH-v0.8.0-linux-x64.tar.gz',size:1,sha256:'f'.repeat(64),page:'https://github.com/Aliazadi-1776/WASH/releases/tag/v0.8.0'};
test('automatic update downloads once, persists opt-out and refuses installation while SSH sessions are active',async t=>{
 const config=await mkdtemp(join(tmpdir(),'wash-update-state-'));t.after(()=>rm(config,{recursive:true,force:true}));let installs=0,downloads=0;
 const io:UpdateIO={async check(){return release;},async verify(){throw new Error('not cached');},async download(_r,directory,_signal,progress){downloads++;await mkdir(directory,{recursive:true});progress(100);return join(directory,release.name);},async apply(){installs++;return {message:'Test install completed'};}};
 const service=new UpdateService('0.7.0',{kind:'bundle',root:config,prefix:config},config,io);t.after(()=>service.dispose());await service.check();assert.equal(service.phase,'ready');assert.equal(downloads,1);assert.equal(service.percent,100);
 await service.install(2);assert.equal(installs,0);assert.equal(service.phase,'ready');assert.match(service.message,/Close 2/);await service.install(0);assert.equal(installs,1);assert.equal(service.phase,'installed');
 await service.toggle();assert.equal(JSON.parse(await readFile(join(config,'updates.json'),'utf8')).enabled,false);
 const second=new UpdateService('0.7.0',{kind:'source',root:config},config,{...io,async check(){throw new Error('Disabled checks must not run');}});t.after(()=>second.dispose());await second.start();assert.equal(second.enabled,false);assert.equal(second.phase,'idle');
});
test('source updates notify without downloading; unavailable network leaves app usable and supports retry',async t=>{
 const config=await mkdtemp(join(tmpdir(),'wash-update-source-'));t.after(()=>rm(config,{recursive:true,force:true}));let attempts=0;
 const io:UpdateIO={async check(){if(attempts++===0)throw new Error('Network unavailable');return release;},async verify(){},async download(){throw new Error('Source must not auto download');},async apply(){throw new Error('Source must not install');}};
 const service=new UpdateService('0.7.0',{kind:'source',root:config},config,io);t.after(()=>service.dispose());await service.check();assert.equal(service.phase,'error');assert.equal(service.message,'Network unavailable');await service.check();assert.equal(service.phase,'available');assert.match(service.message,/Git/);
 // A persisted opt-out also survives a restart without touching profile config.
 await writeFile(join(config,'config.toml'),'user profiles');await service.toggle();assert.equal(await readFile(join(config,'config.toml'),'utf8'),'user profiles');
});
test('cancelled checks cannot start a late background download after cancellation',async t=>{
 const config=await mkdtemp(join(tmpdir(),'wash-update-cancel-'));t.after(()=>rm(config,{recursive:true,force:true}));
 let finish!:(value:Release)=>void,downloads=0;const deferred=new Promise<Release>(resolve=>{finish=resolve;});
 const io:UpdateIO={async check(){return deferred;},async verify(){throw new Error('not cached');},async download(){downloads++;throw new Error('Cancelled download started');},async apply(){return {message:''};}};
 const service=new UpdateService('0.7.0',{kind:'bundle',root:config,prefix:config},config,io);t.after(()=>service.dispose());
 const pending=service.check();service.cancel();finish(release);await pending;assert.equal(downloads,0);assert.equal(service.phase,'idle');assert.match(service.message,/cancelled/);
});
