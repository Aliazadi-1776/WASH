import type {FilesWorkspace} from './workspace.js';
import type {FileEntry,TransferJob} from './schema.js';
import {bytes,date,permissions} from './format.js';
export class FileActions {
 constructor(private view:FilesWorkspace,private notify:(message:string)=>void){}
 private get model(){return this.view.model;}
 private get state(){return this.view.state;}
 private get entry(){return this.view.pane.selected();}
 private selected():FileEntry[]{return this.model.selected(this.state,this.entry);}
 open():void{const entry=this.entry;if(!entry){this.parent();return;}if(entry.kind==='directory')this.view.run(this.model.load(this.state,entry.id));else this.metadata();}
 parent():void{if(this.state.listing)this.view.run(this.model.load(this.state,this.state.listing.parent));}
 home():void{if(this.state.listing)this.view.run(this.model.load(this.state,this.state.listing.home));}
 refresh():void{this.view.run(this.model.load(this.state));}
 path():void{const state=this.state;this.view.dialog.show('Go to directory',`${state.location==='local'?'Local computer':this.model.label(state.context)}\nEnter an absolute path, or a path relative to the current directory.`,[{label:'Cancel',key:'escape',run:()=>{}},{label:'Open',key:'o',run:async value=>{await this.model.load(state,undefined,value);if(state.error)throw new Error(state.error);}}],state.listing?.editable_path??'');}
 mkdir():void{const state=this.state,directory=state.listing;if(!directory){this.notify('Open a directory first.');return;}this.view.dialog.show('Create folder',`Create a folder in:\n${directory.path}`,[{label:'Cancel',key:'escape',run:()=>{}},{label:'Create',key:'c',run:async name=>{await this.model.operation({action:'mkdir',directory:directory.directory,name});await this.model.load(state);}}],'');}
 rename():void{const state=this.state,entry=this.entry;if(!entry){this.notify('Select a file or folder to rename.');return;}this.view.dialog.show('Rename',`Rename this ${entry.kind}:\n${entry.name}\nExisting destinations are never replaced.`,[{label:'Cancel',key:'escape',run:()=>{}},{label:'Rename',key:'r',run:async name=>{await this.model.operation({action:'rename',entry:entry.id,name});await this.model.load(state);}}],entry.editable_name??'');}
 delete():void{
  const state=this.state,entries=this.selected();if(!entries.length){this.notify('Select files or folders first.');return;}
  this.view.dialog.show('Delete permanently?',`${entries.length} selected in ${state.listing?.path}\n${entries.map(e=>e.name).join('\n')}\n\nFolders and their contents will be removed. Symbolic links are removed without following their targets.`,[{label:'Cancel',key:'escape',run:()=>{}},{label:'Delete',key:'d',run:async()=>{
   const result=await this.model.operation({action:'delete',entries:entries.map(e=>e.id),recursive:true,confirmed:true});await this.model.load(state);
   if(result.kind==='mutation'){this.notify(`${result.completed} items removed.`);if(result.failed.length)throw new Error(result.failed.map(e=>`${e.path}: ${e.message}`).join('\n'));}
  }}]);
 }
 metadata():void{const entry=this.entry;if(!entry){this.notify('Select a file or folder first.');return;}this.view.run((async()=>{const result=await this.model.operation({action:'metadata',entry:entry.id});if(result.kind!=='metadata'||!this.view.visible)return;this.view.dialog.show('File information',`${result.path}\n\nType: ${result.metadata.kind}\nSize: ${result.metadata.size} bytes (${bytes(result.metadata.size)})\nPermissions: ${permissions(result.metadata.permissions)}\nModified: ${date(result.metadata.modified)}\n\nLinks are shown as links. Files are never executed or previewed automatically.`,[{label:'Close',key:'escape',run:()=>{}}]);})());}
 transfer():void{this.view.run(this.model.transfer(this.state,this.selected()).then(()=>{this.notify('Added to transfer queue. F9 opens the queue; Enter shows details.');}));}
 job(job:TransferJob):void{
  const detail=`Source: ${job.source}\nDestination: ${job.destination}\nState: ${job.state}\nTransferred: ${job.transferred} / ${job.total??'unknown'} bytes${job.error?'\nError: '+job.error.code+' · '+job.error.message:''}${job.partial?'\nRetained partial: '+job.partial:''}${job.warning_count?'\nSkipped links / special files: '+job.warning_count+'\n'+job.warnings.join('\n'):''}`;
  if(job.state==='waiting'){
   this.view.dialog.show('Destination already exists',detail+'\n\nChoose a new name, skip this transfer, or explicitly replace a regular file. Folders are never merged.',[
    {label:'Back',key:'escape',run:()=>{}},
    {label:'Skip',key:'s',run:()=>this.model.client.files({action:'resolve',transfer:job.id,decision:'skip'}).then(()=>{})},
    ...(job.can_overwrite?[{label:'Overwrite',key:'o',run:()=>this.model.client.files({action:'resolve',transfer:job.id,decision:'overwrite'}).then(()=>{})}]:[]),
    {label:'Rename',key:'r',run:(name:string)=>this.model.client.files({action:'resolve',transfer:job.id,decision:'rename',name}).then(()=>{})},
   ],'');return;
  }
  this.view.dialog.show(`Transfer #${job.id}`,detail,[{label:'Close',key:'escape',run:()=>{}},...(['failed','cancelled'].includes(job.state)?[{label:'Retry',key:'r',run:()=>this.model.client.files({action:'retry',transfer:job.id}).then(()=>{})}]:!['completed','skipped'].includes(job.state)?[{label:'Cancel transfer',key:'c',run:()=>this.model.client.files({action:'cancel',transfer:job.id}).then(()=>{})}]:[])]);
 }
}
