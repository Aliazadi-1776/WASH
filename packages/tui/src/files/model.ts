import {EventEmitter} from 'node:events';
import type {EngineClient} from '../ipc/client.js';
import type {Connection} from '../ui/connection-form.js';
import type {FileData,FileEntry,FileEvent,Listing,TransferJob} from './schema.js';
export interface PanelState {
 location:'local'|'remote';context:number|undefined;listing:Listing|undefined;entries:FileEntry[];
 marked:Set<number>;filter:string;back:number[];forward:number[];busy:boolean;error:string;generation:number;
}
interface Server {connection:Connection|undefined;home:number|undefined;state:'connecting'|'connected'|'disconnected';message:string}
const panel=(location:PanelState['location']):PanelState=>({location,context:undefined,listing:undefined,entries:[],marked:new Set(),filter:'',back:[],forward:[],busy:false,error:'',generation:0});
export const terminalJob=(job:TransferJob):boolean=>['completed','failed','cancelled','skipped'].includes(job.state);
export class FileModel extends EventEmitter<{change:[];auth:[FileEvent];message:[string]}> {
 panels:[PanelState,PanelState]=[panel('local'),panel('remote')];readonly jobs=new Map<number,TransferJob>();readonly servers=new Map<number,Server>();
 preserve=false;visible=false;busyOperations=0;
 private disposed=false;private contexts=new Map<string,number>();private refreshing:NodeJS.Timeout|undefined;
 constructor(readonly client:EngineClient){super();client.on('files',this.event);}
 get local():PanelState{return this.panels.find(p=>p.location==='local')!;}
 get remote():PanelState{return this.panels.find(p=>p.location==='remote')!;}
 get activeCount():number{return [...this.jobs.values()].filter(j=>!terminalJob(j)).length+[...this.servers.values()].filter(s=>s.state==='connecting').length+this.busyOperations+this.panels.filter(p=>p.busy).length;}
 label(context:number|undefined):string{return context===undefined?'Choose saved server · F4':this.servers.get(context)?.connection?.target??'SFTP server';}
 changed():void{if(!this.disposed)this.emit('change');}
 async open(connection?:Connection):Promise<void>{
  this.visible=true;void this.load(this.local);
  if(connection&&this.remote.context===undefined)await this.connect(connection);
  else if(this.remote.context!==undefined){const server=this.servers.get(this.remote.context);if(server?.state==='connected')void this.load(this.remote,this.remote.listing?.directory??server.home);}
  this.changed();
 }
 async connect(connection:Connection):Promise<void>{
  const key=JSON.stringify(connection),existing=this.contexts.get(key);
  if(existing!==undefined&&this.servers.get(existing)?.state==='connected'){
   if(this.remote.context!==existing){this.remote.context=existing;this.remote.listing=undefined;this.remote.back=[];this.remote.forward=[];await this.load(this.remote,this.servers.get(existing)?.home);}return;
  }
  if(existing!==undefined)await this.client.files({action:'disconnect',context:existing});
  for(const [id,server]of this.servers)if(server.state==='disconnected'&&![...this.jobs.values()].some(j=>j.context===id&&!terminalJob(j))){await this.client.files({action:'disconnect',context:id});this.servers.delete(id);}
  this.remote.busy=true;this.remote.error='Connecting to '+connection.target+'…';this.changed();
  try{
   const {credential,...options}=connection;
   const reply=await this.client.files({action:'connect',connection:options,...(credential?{credential}:{})});if(reply.kind!=='opened')throw new Error('Unexpected SFTP connection response.');
   this.contexts.set(key,reply.context);const server=this.servers.get(reply.context)??{connection:undefined,home:undefined,state:'connecting' as const,message:''};server.connection=connection;this.servers.set(reply.context,server);
   this.remote.context=reply.context;this.remote.listing=undefined;this.remote.entries=[];this.remote.back=[];this.remote.forward=[];this.remote.marked.clear();this.remote.filter='';
   if(server.state==='connected'&&server.home!==undefined)await this.load(this.remote,server.home);else if(server.state==='disconnected'){this.remote.busy=false;this.remote.error=server.message;}
  }catch(error){this.remote.busy=false;this.remote.error=message(error);}finally{this.changed();}
 }
 async disconnect():Promise<void>{const context=this.remote.context;if(context===undefined)return;await this.client.files({action:'disconnect',context});const server=this.servers.get(context);if(server)server.state='disconnected';this.remote.generation++;this.remote.context=undefined;this.remote.listing=undefined;this.remote.entries=[];this.remote.busy=false;this.remote.error='Disconnected. Choose a server with F4.';this.changed();}
 async load(state:PanelState,directory?:number,path?:string,history=true):Promise<void>{
  if(state.location==='remote'&&state.context===undefined)return;
  const generation=++state.generation;state.busy=true;state.error='';const previous=state.listing?.directory;const marks=new Set(state.entries.filter(e=>state.marked.has(e.id)).map(e=>e.name));this.changed();
  try{
   const context=state.location==='remote'?state.context:undefined,index=this.panels.indexOf(state);
   let data=await this.client.files({action:'list',panel:index,...(context===undefined?{}:{context}),...(directory===undefined?(previous===undefined?{}:{directory:previous}):{directory}),...(path===undefined?{}:{path})});
   if(data.kind!=='listing')throw new Error('Unexpected directory response.');let listing=data;const entries=[...data.entries];
   while(data.next!==null){data=await this.client.files({action:'list',panel:index,snapshot:data.snapshot,offset:data.next});if(data.kind!=='listing')throw new Error('Unexpected directory page.');entries.push(...data.entries);listing=data;}
   if(this.disposed||state.generation!==generation)return;
   if(history&&previous!==undefined&&previous!==listing.directory){state.back.push(previous);if(state.back.length>64)state.back.shift();state.forward=[];state.filter='';}
   state.listing={...listing,entries};state.entries=entries;state.marked=previous===listing.directory?new Set(entries.filter(e=>marks.has(e.name)).map(e=>e.id)):new Set();
  }catch(error){if(state.generation===generation)state.error=message(error);}finally{if(state.generation===generation){state.busy=false;this.changed();}}
 }
 async history(state:PanelState,forward:boolean):Promise<void>{const source=forward?state.forward:state.back,target=forward?state.back:state.forward;const directory=source.pop();if(directory===undefined)return;if(state.listing)target.push(state.listing.directory);await this.load(state,directory,undefined,false);}
 async swap():Promise<void>{this.panels=[this.panels[1],this.panels[0]];for(const state of this.panels)state.generation++;this.changed();await Promise.all(this.panels.map(state=>this.load(state,state.listing?.directory,undefined,false)));}
 selected(state:PanelState,focused:FileEntry|undefined):FileEntry[]{return state.marked.size?state.entries.filter(e=>state.marked.has(e.id)):focused?[focused]:[];}
 async transfer(state:PanelState,selected:FileEntry[]):Promise<void>{const destination=this.panels.find(p=>p!==state);if(!selected.length)throw new Error('Select a file or folder first.');if(!destination?.listing)throw new Error('Choose a destination directory in the other pane first.');await this.client.files({action:'enqueue',entries:selected.map(e=>e.id),destination:destination.listing.directory,preserve:this.preserve});}
 async operation(request:Parameters<EngineClient['files']>[0]):Promise<FileData>{this.busyOperations++;this.changed();try{return await this.client.files(request);}finally{this.busyOperations--;this.changed();}}
 async refresh():Promise<void>{await Promise.all(this.panels.map(p=>this.load(p,p.listing?.directory,undefined,false)));}
 private event=(event:FileEvent):void=>{
  if(this.disposed)return;
  if(event.kind==='auth'||event.kind==='auth_closed'){this.emit('auth',event);return;}
  if(event.kind==='notice'){this.emit('message',event.message);return;}
  if(event.kind==='transfer'){
   const previous=this.jobs.get(event.job.id);this.jobs.set(event.job.id,event.job);
   if(previous?.state!==event.job.state&&terminalJob(event.job)){
    this.emit('message',`Transfer ${event.job.id}: ${event.job.state}${event.job.warning_count?' · '+event.job.warning_count+' links/special files not copied':''}${event.job.error?' · '+event.job.error.message:''}${event.job.partial?' · Partial: '+event.job.partial:''}`);
    if(this.visible){clearTimeout(this.refreshing);this.refreshing=setTimeout(()=>{if(!this.disposed&&this.visible&&!this.busyOperations)void this.refresh();},250);}
   }
   if(event.job.state==='waiting'&&previous?.state!=='waiting')this.emit('message','A transfer needs a collision decision. Focus the queue with F9 and press Enter.');
  }else if(event.kind==='connected'||event.kind==='disconnected'){
   const server=this.servers.get(event.context)??{connection:undefined,home:undefined,state:'connecting' as const,message:''};
   server.state=event.kind;server.message=event.kind==='disconnected'?event.message:'';if(event.kind==='connected')server.home=event.home;this.servers.set(event.context,server);
   if(this.remote.context===event.context){this.remote.busy=false;this.remote.error=server.message;if(event.kind==='connected')void this.load(this.remote,event.home);}
  }
  this.changed();
 };
 dispose():void{this.disposed=true;clearTimeout(this.refreshing);this.client.off('files',this.event);this.removeAllListeners();}
}
export function message(error:unknown):string{return error instanceof Error?error.message:'The file operation failed.';}
