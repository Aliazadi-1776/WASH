import {EventEmitter} from 'node:events';
import {mkdir,readFile,writeFile,rename,readdir,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {check,download,type Release} from './releases.js';
import {apply,verify} from './install.js';
import {configDirectory,type Installation} from './installation.js';
export type UpdateIO={check:typeof check;download:typeof download;apply:typeof apply;verify:typeof verify};
export type Phase='idle'|'checking'|'downloading'|'available'|'ready'|'installing'|'installed'|'error';
export class UpdateService extends EventEmitter {
 phase:Phase='idle';enabled=true;quitAfterInstall=false;message='Automatic checks and downloads are on.';release:Release|undefined;percent=0;
 private file:string|undefined;private controller:AbortController|undefined;private timer:NodeJS.Timeout|undefined;private disposed=false;
 private saving:Promise<void>=Promise.resolve();
 private lastCheck=0;private readonly directory:string;private readonly settings:string;private restartAction:(()=>Promise<void>)|undefined;
 constructor(readonly version:string,readonly installation:Installation,private readonly config=configDirectory(),private readonly io:UpdateIO={check,download,apply,verify}){
  super();this.directory=join(config,'updates');this.settings=join(config,'updates.json');
 }
 async start():Promise<void>{
  try{const settings=JSON.parse(await readFile(this.settings,'utf8'));this.enabled=settings.enabled!==false;this.lastCheck=Number.isSafeInteger(settings.lastCheck)?settings.lastCheck:0;}catch{}
  if(this.disposed)return;
  this.timer=setInterval(()=>{if(this.enabled&&Date.now()-this.lastCheck>=24*60*60*1000)void this.check();},60*60*1000);this.timer.unref();
  if(this.enabled)void this.check();
 }
 private state(phase:Phase,message:string):void{if(this.disposed)return;this.phase=phase;this.message=message;this.emit('change');}
 private save():Promise<void>{
  const data=JSON.stringify({enabled:this.enabled,lastCheck:this.lastCheck});
  const operation=this.saving.catch(()=>{}).then(async()=>{
   await mkdir(this.config,{recursive:true,mode:0o700});const temporary=this.settings+`.${process.pid}.tmp`;
   try{await writeFile(temporary,data,{mode:0o600});await rename(temporary,this.settings);}finally{await rm(temporary,{force:true});}
  });this.saving=operation;return operation;
 }

 async toggle():Promise<void>{this.enabled=!this.enabled;if(!this.enabled&&['checking','downloading'].includes(this.phase))this.cancel();await this.save();this.emit('change');if(this.enabled&&this.phase==='idle')void this.check();}
 cancel():void{this.controller?.abort();this.state(this.release?"available":"idle","Update download/check cancelled. Check now to retry.");}
 async check():Promise<void>{
  if(this.disposed||['checking','downloading','installing','installed'].includes(this.phase))return;
  this.controller?.abort();this.controller=new AbortController();const control=this.controller,signal=AbortSignal.any([control.signal,AbortSignal.timeout(20000)]);
  this.state('checking','Checking GitHub for a newer WASH release…');
  try{
   this.release=await this.io.check(this.version,this.installation.kind,signal);this.lastCheck=Date.now();await this.save();
   if(control.signal.aborted||this.disposed)return;
   if(!this.release){this.state('idle',`WASH ${this.version} is up to date.`);return;}
   if(this.installation.kind==='source'){this.state('available',`WASH ${this.release.version} is available. Update your source with Git and rebuild; local changes are preserved.`);return;}
   await this.download();
  }catch(error){if(!this.disposed&&!control.signal.aborted)this.state('error',error instanceof Error?error.message:'Could not check for updates.');}
 }
 async download():Promise<void>{
  if(!this.release||this.disposed||this.phase==='downloading')return;
  this.controller?.abort();this.controller=new AbortController();const control=this.controller,signal=AbortSignal.any([control.signal,AbortSignal.timeout(10*60*1000)]),release=this.release;
  this.state('downloading',`Downloading WASH ${release.version}…`);
  try{
   const candidate=join(this.directory,release.name);
   try{await this.io.verify(candidate,release);this.file=candidate;}catch{this.file=await this.io.download(release,this.directory,signal,percent=>{this.percent=percent;this.emit('change');});}
   if(control.signal.aborted||this.disposed)return;
   // Retain only this release's owned download, not arbitrary user cache files.
   for(const name of await readdir(this.directory))if(name!==release.name&&/^(?:WASH-v\d+\.\d+\.\d+-(?:windows-x64-setup\.exe|linux-x86_64\.AppImage|linux-x64\.tar\.gz)|wash-ssh[-_]\d+\.\d+\.\d+.*\.(?:deb|rpm))(?:\.[a-f0-9-]{36})?(?:\.partial)?$/u.test(name)){const path=join(this.directory,name);if(!name.endsWith('.partial')||Date.now()-(await stat(path)).mtimeMs>24*60*60*1000)await rm(path,{force:true});}
   this.state('ready',`WASH ${release.version} is downloaded and verified. Install after closing SSH sessions and finishing file operations.`);
  }catch(error){if(!this.disposed&&!control.signal.aborted)this.state('error',error instanceof Error?error.message:'Update download failed.');}
 }
 async install(activeSessions:number):Promise<void>{
  if(activeSessions>0){this.message=`Close ${activeSessions} active SSH session(s) / file operation(s) before installing. Your work is still running.`;this.emit('change');return;}
  if(this.phase!=='ready'||!this.release||!this.file)return;
  this.state('installing','Installing the verified update…');
  try{const result=await this.io.apply(this.file,this.release,this.installation);this.restartAction=result.restart;this.quitAfterInstall=result.quit===true;this.state('installed',result.message);}catch(error){this.state('error',error instanceof Error?error.message:'Update installation failed.');}
 }
 get canRestart():boolean{return !!this.restartAction;}
 async restart():Promise<void>{if(this.restartAction)await this.restartAction();}
 dispose():void{this.disposed=true;this.controller?.abort();clearInterval(this.timer);this.removeAllListeners();}
}
