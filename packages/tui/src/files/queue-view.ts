import {BoxRenderable,TextRenderable,SelectRenderable,SelectRenderableEvents,type CliRenderer} from '@opentui/core';
import {context,palette} from '../ui/controls.js';
import {bytes,fit} from './format.js';
import {FileModel,terminalJob} from './model.js';
import type {TransferJob} from './schema.js';
export class TransferQueueView {
 readonly root:BoxRenderable;readonly list:SelectRenderable;private heading:TextRenderable;private footer:TextRenderable;private jobs:TransferJob[]=[];private signature='';
 constructor(renderer:CliRenderer,private model:FileModel,private open:(job:TransferJob)=>void,private notify:(message:string)=>void){
  const ctx=context(renderer);this.root=new BoxRenderable(ctx,{id:'files-queue',position:'absolute',left:0,top:15,width:'100%',height:6,border:['top'],borderColor:palette.rule,backgroundColor:palette.ink});
  this.heading=new TextRenderable(ctx,{id:'files-queue-heading',position:'absolute',left:1,top:0,height:1,fg:palette.amber,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();this.list.focus();}}});this.root.add(this.heading);
  this.list=new SelectRenderable(ctx,{id:'files-queue-list',position:'absolute',left:1,top:1,width:76,height:3,options:[],showDescription:false,showScrollIndicator:true,textColor:palette.text,selectedTextColor:palette.amber,backgroundColor:palette.ink,selectedBackgroundColor:palette.active,onMouseDown:e=>{if(e.button!==0&&e.button!==2)return;e.stopPropagation();this.list.focus();const selected=this.list.getSelectedIndex(),h=Math.max(1,this.list.height),offset=Math.max(0,Math.min(selected-Math.floor(h/2),this.jobs.length-h));this.list.setSelectedIndex(Math.max(0,Math.min(this.jobs.length-1,offset+e.y-this.list.y)));if(e.button===2){const job=this.selected();if(job)this.open(job);}}});this.list.on(SelectRenderableEvents.ITEM_SELECTED,()=>{const job=this.selected();if(job)open(job);});this.root.add(this.list);
  this.footer=new TextRenderable(ctx,{id:'files-queue-footer',position:'absolute',left:1,top:4,height:1,fg:palette.muted,selectable:false});this.root.add(this.footer);
 }
 selected():TransferJob|undefined{return this.jobs[this.list.getSelectedIndex()];}
 focus():void{this.list.focus();}
 update(width:number,height:number):void{
  this.root.width=width;this.root.height=height;this.list.width=this.footer.width=this.heading.width=Math.max(1,width-3);this.list.height=Math.max(1,height-3);this.footer.top=height-2;this.footer.visible=height>=4;
  const selected=this.selected()?.id;this.jobs=[...this.model.jobs.values()];const active=this.jobs.filter(j=>!terminalJob(j)).length;this.heading.content=`Transfers · ${active} pending/running · up to 2 transfers at once`;
  const options=this.jobs.map(job=>({name:this.row(job,width-4),description:'',value:job.id}));const signature=JSON.stringify(options);
  if(signature!==this.signature){this.signature=signature;this.list.options=options;const index=this.jobs.findIndex(j=>j.id===selected);if(index>=0)this.list.setSelectedIndex(index);}
  this.list.visible=this.jobs.length>0;this.footer.content=this.jobs.length?'Enter details/resolve · C cancel · R retry · Delete clear finished · Tab files':'F5 transfers selected files/folders · Enter on a file shows metadata';
 }
 private row(job:TransferJob,width:number):string{let progress='—';if(job.total!==null){const total=BigInt(job.total),done=BigInt(job.transferred);progress=total?`${done*100n/total}%`:(job.state==='completed'?'100%':'0%');}const state=job.state==='waiting'?'DECISION':job.state.toUpperCase();const label=`#${job.id} ${state}${job.warning_count?' !'+job.warning_count:''}`;return fit(label,23)+fit(`${progress} ${bytes(job.transferred)} / ${bytes(job.total)}`,Math.min(29,Math.max(1,width-23)))+(width>52?fit(` ${job.source} → ${job.destination}`,width-52):'');}
 async cancel():Promise<void>{const job=this.selected();if(!job||terminalJob(job)){this.notify('Select a pending or running transfer.');return;}await this.model.client.files({action:'cancel',transfer:job.id});}
 async retry():Promise<void>{const job=this.selected();if(!job||!['failed','cancelled'].includes(job.state)){this.notify('Select a failed or cancelled transfer to retry.');return;}await this.model.client.files({action:'retry',transfer:job.id});}
 async clear():Promise<void>{const data=await this.model.client.files({action:'clear'});if(data.kind==='cleared'){for(const id of data.ids)this.model.jobs.delete(id);this.notify(`${data.ids.length} finished items cleared. Items with retained partials stay visible.`);this.model.changed();}}
}
