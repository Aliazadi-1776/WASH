import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {copyFile,chmod,mkdtemp,mkdir,readFile,rename,rm,stat,writeFile,statfs} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import type {Release} from './releases.js';
import type {Installation} from './installation.js';
const execute=promisify(execFile);
export async function verify(file:string,release:Release):Promise<void>{
 const info=await stat(file);if(!info.isFile()||info.size!==release.size)throw new Error('Downloaded update changed. Download it again.');
 const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);if(hash.digest('hex')!==release.sha256)throw new Error('Downloaded update changed. Download it again.');
}
function launch(file:string,args:string[]):Promise<void>{return new Promise((resolve,reject)=>{const child=spawn(file,args,{detached:true,stdio:'ignore',windowsHide:false});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});});}
export async function openRelease(url:string):Promise<void>{
 if(!/^https:\/\/github\.com\/Aliazadi-1776\/WASH\/releases(?:\/tag\/v\d+\.\d+\.\d+)?$/u.test(url))throw new Error('Untrusted release URL.');
 if(process.platform==='win32')await launch('explorer.exe',[url]);else await launch('xdg-open',[url]);
}
export async function apply(file:string,release:Release,installation:Installation):Promise<{message:string;restart?:()=>Promise<void>;quit?:boolean}>{
 await verify(file,release);
 switch(installation.kind){
  case 'appimage': {
   const destination=installation.destination;if(!destination)throw new Error('Cannot locate this AppImage.');
   const temporary=join(dirname(destination),`.wash-update-${release.version}.partial`);
   try{await copyFile(file,temporary);await chmod(temporary,0o755);await verify(temporary,release);await rename(temporary,destination);}finally{await rm(temporary,{force:true});}
   return {message:`WASH ${release.version} installed. Restart when ready.`,restart:()=>launch(destination,['--app'])};
  }
  case 'bundle': {
   // Versioned sibling payloads preserve other open WASH windows and rollback.
   const base=join(installation.prefix!,'share/wash/bundles');await mkdir(base,{recursive:true,mode:0o700});
   const space=await statfs(base);if(space.bavail*space.bsize<Math.max(release.size*6,500*1024*1024))throw new Error('Free at least 500 MiB before installing this update.');
   const staging=await mkdtemp(join(base,'.update-')),destination=join(base,release.version),top=`WASH-v${release.version}-linux-x64`;
   try{
    // List first. GNU tar itself rejects parent traversal; reject links/special
    // files too before extraction. No shell is used, including for user paths.
    const listing=await execute('tar',['-tzvf',file],{maxBuffer:8*1024*1024,timeout:30000,env:{...process.env,LC_ALL:'C'}});
    const rows=listing.stdout.trimEnd().split('\n');
    if(rows.length>20000||rows.some(row=>!/^[-d]/u.test(row)))throw new Error('Unsafe files in update archive.');
    const names=(await execute('tar',['-tzf',file],{maxBuffer:8*1024*1024,timeout:30000})).stdout.trimEnd().split('\n');
    if(names.some(name=>!name.startsWith(top+'/')||name.split('/').includes('..')||/[\x00-\x1f\\]/u.test(name)))throw new Error('Unsafe update archive paths.');
    await execute('tar',['-xzf',file,'-C',staging,'--strip-components=1','--no-same-owner','--no-same-permissions'],{timeout:120000,maxBuffer:65536});
    const metadata=JSON.parse(await readFile(join(staging,'package.json'),'utf8'));if(metadata.version!==release.version)throw new Error('Update payload version mismatch.');
    await stat(join(staging,'lib/wash-window'));await stat(join(staging,'lib/wash-engine'));
    await rename(staging,destination); // Existing payloads are never replaced.
    const manifestPath=join(installation.prefix!,'share/wash/install.json');
    const backup=new Map<string,{data:Buffer;mode:number}>();
    const oldManifest=await readFile(manifestPath).catch(()=>undefined);
    if(oldManifest){
     const manifest=JSON.parse(oldManifest.toString('utf8'));
     for(const entry of [...manifest.files,{path:manifestPath}]){
      if(!entry.path.startsWith(installation.prefix!+'/'))continue;
      try{backup.set(entry.path,{data:await readFile(entry.path),mode:(await stat(entry.path)).mode});}catch{}
     }
    }
    try{await execute(join(destination,'tools/node/bin/node'),[join(destination,'scripts/install.mjs'),'--prefix',installation.prefix!],{timeout:30000,maxBuffer:65536});}
    catch(error){
     // Restore the old registered launchers if a partial integration fails.
     for(const [path,entry]of backup){await writeFile(path,entry.data,{mode:entry.mode});await chmod(path,entry.mode);}
     await rm(destination,{recursive:true,force:true});throw error;
    }
    return {message:`WASH ${release.version} installed. Restart when ready.`,restart:()=>launch(join(destination,'bin/wash-app'),[])};
   }finally{await rm(staging,{recursive:true,force:true});}
  }
  case 'windows':
   // Interactive Inno Setup respects custom install paths and elevation policy.
   // CloseApplications=no prevents killing another window's live SSH sessions.
   await new Promise<void>((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',
     'Wait-Process -Id ([int]$env:WASH_UPDATE_PID) -ErrorAction SilentlyContinue; $parent=Get-Process -Id ([int]$env:WASH_UPDATE_PARENT) -ErrorAction SilentlyContinue; if($parent -and $parent.ProcessName -eq "wash-engine"){Wait-Process -Id $parent.Id -ErrorAction SilentlyContinue}; Start-Process -FilePath $env:WASH_UPDATE_PACKAGE'],
     {detached:true,stdio:'ignore',windowsHide:true,env:{...process.env,WASH_UPDATE_PID:String(process.pid),WASH_UPDATE_PARENT:String(process.ppid),WASH_UPDATE_PACKAGE:file}});
    child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});
   });return {message:'WASH will close before the Windows installer opens. Complete it, then reopen WASH.',quit:true};
  case 'deb':case 'rpm':
   // The distribution's package manager owns authorization and dependencies.
   await launch('xdg-open',[file]);return {message:'Package installer opened. Approve installation, then reopen WASH.'};
  default:throw new Error('Source checkouts are updated with Git. Open the release for build instructions.');
 }
}
