import {BoxRenderable,TextRenderable,InputRenderable,SelectRenderable,InputRenderableEvents,SelectRenderableEvents,type CliRenderer} from '@opentui/core';
import {context,palette} from '../ui/controls.js';
import {bytes,date,fit,permissions} from './format.js';
import type {FileModel,PanelState} from './model.js';
import type {FileEntry} from './schema.js';
interface Actions {focus:()=>void;open:()=>void;path:()=>void;menu:(x:number,y:number,file:boolean)=>void;changed:()=>void}
export class FilePane {
 readonly root:BoxRenderable;readonly list:SelectRenderable;readonly filter:InputRenderable;
 private heading:TextRenderable;private path:TextRenderable;private columns:TextRenderable;private info:TextRenderable;private empty:TextRenderable;
 private rows:(FileEntry|undefined)[]=[];private signature='';private viewportWidth=40;private viewportHeight=15;private clicked=0;private clickedAt=0;private anchor=0;private updating=false;private state:PanelState;
 constructor(renderer:CliRenderer,readonly index:number,private model:FileModel,actions:Actions){
  this.state=model.panels[index]!;const ctx=context(renderer);
  this.root=new BoxRenderable(ctx,{id:`files-pane-${index}`,position:'absolute',top:3,left:0,width:40,height:15,border:true,borderColor:palette.rule,backgroundColor:palette.surface});
  this.heading=new TextRenderable(ctx,{id:`files-heading-${index}`,position:'absolute',top:0,left:1,height:1,fg:palette.text,attributes:1,selectable:false});this.root.add(this.heading);
  this.path=new TextRenderable(ctx,{id:`files-path-${index}`,position:'absolute',top:1,left:1,height:1,fg:palette.muted,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();actions.focus();actions.path();}}});this.root.add(this.path);
  this.filter=new InputRenderable(ctx,{id:`files-filter-${index}`,position:'absolute',top:2,left:1,width:30,maxLength:256,placeholder:'Filter files…  Ctrl+F',textColor:palette.text,placeholderColor:palette.muted,backgroundColor:palette.ink});
  this.filter.on(InputRenderableEvents.INPUT,()=>{if(this.updating)return;this.state.filter=this.filter.value;this.state.marked.clear();model.changed();});this.root.add(this.filter);
  this.columns=new TextRenderable(ctx,{position:'absolute',top:3,left:1,height:1,fg:palette.muted,selectable:false});this.root.add(this.columns);
  this.list=new SelectRenderable(ctx,{id:`files-list-${index}`,position:'absolute',left:1,top:4,width:30,height:7,options:[],showDescription:false,showScrollIndicator:true,textColor:palette.text,selectedTextColor:palette.amber,backgroundColor:palette.surface,selectedBackgroundColor:palette.active,onMouseDown:e=>{
   if(e.button!==0&&e.button!==2)return;e.stopPropagation();actions.focus();this.list.focus();
   const selected=this.list.getSelectedIndex(),height=Math.max(1,this.list.height),offset=Math.max(0,Math.min(selected-Math.floor(height/2),this.rows.length-height));
   const index=Math.max(0,Math.min(this.rows.length-1,offset+e.y-this.list.y));this.list.setSelectedIndex(index);const entry=this.selected();
   if(e.button===2){actions.menu(e.x,e.y,!!entry);return;}
   if(e.modifiers.ctrl&&entry)this.toggle();else if(e.modifiers.shift)this.range(index);else this.anchor=index;
   const id=entry?.id??this.state.listing?.parent??0,now=Date.now();if(id&&id===this.clicked&&now-this.clickedAt<400&&!e.modifiers.ctrl&&!e.modifiers.shift)actions.open();this.clicked=id;this.clickedAt=now;this.metadata();
  }});this.list.on(SelectRenderableEvents.SELECTION_CHANGED,()=>{this.metadata();actions.changed();});this.root.add(this.list);
  this.empty=new TextRenderable(ctx,{id:`files-empty-${index}`,position:'absolute',left:2,top:5,width:30,height:4,fg:palette.muted,selectable:false});this.root.add(this.empty);
  this.info=new TextRenderable(ctx,{id:`files-info-${index}`,position:'absolute',left:1,top:12,width:30,height:2,fg:palette.muted,selectable:false});this.root.add(this.info);
 }
 setSize(width:number,height:number):void{this.viewportWidth=width;this.viewportHeight=height;this.root.width=width;this.root.height=height;}
 selected():FileEntry|undefined{return this.rows[this.list.getSelectedIndex()];}
 focus():void{this.list.focus();}
 toggle():void{const entry=this.selected();if(!entry)return;if(this.state.marked.has(entry.id))this.state.marked.delete(entry.id);else this.state.marked.add(entry.id);this.model.changed();}
 range(index:number):void{for(let n=Math.min(this.anchor,index);n<=Math.max(this.anchor,index);n++){const entry=this.rows[n];if(entry)this.state.marked.add(entry.id);}this.model.changed();}
 selectAll():void{this.state.marked=new Set(this.rows.flatMap(e=>e?[e.id]:[]));this.model.changed();}
 update(state:PanelState,active:boolean):void{
  this.state=state;this.root.borderColor=active?palette.amber:palette.rule;
  const width=Math.max(1,this.viewportWidth-4);this.heading.width=this.path.width=this.filter.width=this.columns.width=this.info.width=width;
  this.list.width=width;this.list.height=Math.max(1,this.viewportHeight-8);this.empty.width=width-2;this.info.top=this.viewportHeight-4;
  const label=state.location==='local'?'LOCAL':`REMOTE · ${this.model.label(state.context)}`;
  this.heading.content=fit(`${active?'▸ ':'  '}${label}${state.busy?' · loading…':''}`,width);
  this.path.content=fit(state.listing?.path??(state.location==='local'?'Your computer':'Choose a server with F4'),width);
  this.updating=true;if(this.filter.value!==state.filter)this.filter.value=state.filter;this.updating=false;
  this.columns.content=fit('Name',Math.max(1,width-11))+fit('Size',11);
  const signature=`${state.listing?.snapshot}/${state.filter}/${[...state.marked].join(',')}/${width}`;
  if(signature!==this.signature){
   const previous=this.selected()?.name;this.signature=signature;this.clicked=0;const matches=state.entries.filter(e=>e.name.toLocaleLowerCase().includes(state.filter.toLocaleLowerCase()));this.rows=state.listing?[undefined,...matches]:[];
   this.list.options=this.rows.map(entry=>({name:entry?`${state.marked.has(entry.id)?'●':' '} ${fit(entry.name+(entry.kind==='directory'?'/':entry.kind==='symlink'?' @':''),Math.max(1,width-14))} ${fit(entry.kind==='directory'?'<DIR>':entry.kind==='symlink'?'<LINK>':bytes(entry.size),10)}`:'  ..   Parent directory',description:'',value:entry?.id??state.listing?.parent}));
   const selected=this.rows.findIndex(e=>e?.name===previous);this.list.setSelectedIndex(selected>=0?selected:state.filter&&matches.length?1:0);
  }
  this.list.visible=!!state.listing;this.empty.visible=!state.listing||!!state.error||this.rows.length<=1;
  this.empty.content=state.error||(!state.listing?(state.busy?'Connecting / reading directory…':state.location==='remote'?'Choose saved server [F4]\nor open an SSH connection first.':'Reading your home directory…'):state.filter?'No matching files.':'This directory is empty.');
  this.metadata();
 }
 private metadata():void{const entry=this.selected();this.info.content=this.state.error||`${this.state.marked.size} selected · ${this.state.entries.length} entries\n${entry?`${entry.kind} · ${entry.size} bytes · ${permissions(entry.permissions)} · ${date(entry.modified)}`:'Backspace parent · Alt+Home home'}`;}
}
