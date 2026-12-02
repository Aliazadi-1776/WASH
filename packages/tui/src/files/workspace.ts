import {BoxRenderable,TextRenderable,type CliRenderer,type KeyEvent} from '@opentui/core';
import type {EngineClient} from '../ipc/client.js';
import type {Connection} from '../ui/connection-form.js';
import {ActionMenu,context,palette} from '../ui/controls.js';
import {FileModel,message} from './model.js';
import {FilePane} from './pane.js';
import {FileDialog} from './dialog.js';
import {FileAuthentication} from './auth.js';
import {TransferQueueView} from './queue-view.js';
import {FileActions} from './actions.js';
export class FilesWorkspace {
 readonly model:FileModel;readonly root:BoxRenderable;readonly panes:[FilePane,FilePane];readonly queue:TransferQueueView;readonly dialog:FileDialog;readonly authentication:FileAuthentication;readonly menu:ActionMenu;readonly actions:FileActions;
 private title:TextRenderable;private back:TextRenderable;private buttons:TextRenderable[]=[];private buttonWidths:number[]=[];private active=0;private queueHeight=2;
 constructor(private renderer:CliRenderer,client:EngineClient,private chooseServer:()=>void,private returned:()=>void,private notify:(message:string)=>void){
  this.model=new FileModel(client);const ctx=context(renderer);
  this.root=new BoxRenderable(ctx,{id:'files-workspace',position:'absolute',top:2,left:0,width:'100%',height:20,zIndex:50,backgroundColor:palette.ink,visible:false,onMouseDown:e=>{if(e.button===0)this.menu.hide();}});
  this.title=new TextRenderable(ctx,{id:'files-title',position:'absolute',left:1,top:0,height:1,fg:palette.amber,attributes:1,selectable:false});this.root.add(this.title);
  this.back=new TextRenderable(ctx,{id:'files-back',position:'absolute',right:1,top:0,height:1,content:' Back [F10] ',fg:palette.text,bg:palette.active,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();this.hide();}}});this.root.add(this.back);
  this.dialog=new FileDialog(renderer,()=>this.focus());this.authentication=new FileAuthentication(renderer,this.model,()=>this.focus(),notify);
  this.queue=new TransferQueueView(renderer,this.model,job=>this.actions.job(job),notify);
  this.panes=[0,1].map(index=>new FilePane(renderer,index,this.model,{focus:()=>this.focus(index),open:()=>this.actions.open(),path:()=>this.actions.path(),menu:(x,y)=>this.showMenu(x,y),changed:()=>{}})) as [FilePane,FilePane];
  this.actions=new FileActions(this,notify);
  const actions=[{label:'F5 Copy',run:()=>this.actions.transfer()},{label:'F6 Rename',run:()=>this.actions.rename()},{label:'F7 Folder',run:()=>this.actions.mkdir()},{label:'F8 Delete',run:()=>this.actions.delete()},{label:'F9 Queue',run:()=>this.queue.focus()},{label:'More',run:()=>this.showMenu(1,4)}];
  this.buttons=actions.map((action,index)=>{this.buttonWidths.push(action.label.length+2);const button=new TextRenderable(ctx,{id:`files-action-${index}`,position:'absolute',left:1,top:1,height:1,width:action.label.length+2,content:` ${action.label} `,fg:palette.text,bg:palette.surface,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();action.run();}}});this.root.add(button);return button;});
  this.menu=new ActionMenu(renderer,[
   {label:'Open folder / file information · Enter',run:()=>this.actions.open()},
   {label:'Copy to other pane · F5',run:()=>this.actions.transfer()},
   {label:'Rename · F6',run:()=>this.actions.rename()},
   {label:'Create folder · F7',run:()=>this.actions.mkdir()},
   {label:'Delete selected · F8',run:()=>this.actions.delete()},
   {label:'Choose saved server · F4',run:chooseServer},
   {label:'Enter path · Ctrl+L',run:()=>this.actions.path()},
   {label:'Home · Alt+Home',run:()=>this.actions.home()},
   {label:'Refresh · Ctrl+R',run:()=>this.actions.refresh()},
   {label:'Swap panes · S',run:()=>this.run(this.model.swap())},
   {label:'Preserve permissions / time · P',run:()=>this.togglePreserve()},
   {label:'Disconnect SFTP',run:()=>this.run(this.model.disconnect())},
  ],'files-menu');
  for(const pane of this.panes)this.root.add(pane.root);this.root.add(this.queue.root);
  this.model.on('change',this.update);this.model.on('message',notify);
 }
 get visible():boolean{return this.root.visible;}
 get pane():FilePane{return this.panes[this.active]!;}
 get state(){return this.model.panels[this.active]!;}
 get overlays(){return [this.menu.root,this.dialog.shade,this.dialog.root,this.authentication.shade,this.authentication.root];}
 get inputs(){return [...this.panes.map(p=>p.filter),this.dialog.input,this.authentication.secret];}
 show(connection?:Connection):void{this.root.visible=true;this.model.visible=true;this.resize();this.focus();this.run(this.model.open(connection));this.authentication.showPending();}
 hide():void{this.model.visible=false;this.root.visible=false;this.menu.hide();if(this.dialog.root.visible)this.dialog.hide();this.authentication.suspend();this.returned();}
 focus(index=this.active):void{this.active=index;this.update();if(this.authentication.root.visible)return;if(this.dialog.root.visible)return;this.pane.focus();}
 resize():void{
  const width=this.renderer.width,height=Math.max(12,this.renderer.height-3),queueHeight=this.model.jobs.size?(height>=30?7:4):2;
  this.queueHeight=queueHeight;this.root.width=width;this.root.height=height;this.title.width=Math.max(1,width-17);this.back.right=1;
  let left=1;for(const [index,button]of this.buttons.entries()){const last=index===this.buttons.length-1;button.left=last?Math.min(left,width-7):left;button.visible=last||left+this.buttonWidths[index]!<=width-8;left+=this.buttonWidths[index]!+1;}
  const first=Math.floor((width-1)/2);for(const [index,pane]of this.panes.entries()){pane.root.top=2;pane.root.left=index===0?0:first+1;pane.setSize(index===0?first:width-first-1,Math.max(8,height-2-queueHeight));}
  this.queue.root.top=height-queueHeight;this.queue.update(width,queueHeight);this.dialog.resize();this.authentication.resize();this.update();
 }
 private update=():void=>{if(!this.root.visible)return;this.title.content=`Files · ${this.model.preserve?'preserve mode/time':'standard permissions'}`;for(const [index,pane]of this.panes.entries())pane.update(this.model.panels[index]!,index===this.active);const height=this.model.jobs.size?(this.renderer.height-3>=30?7:4):2;if(this.queueHeight!==height){this.resize();return;}this.queue.update(this.renderer.width,height);};
 private showMenu(x:number,y:number):void{this.menu.show(x,y,this.renderer.width,this.renderer.height);}
 run(promise:Promise<unknown>):void{void promise.catch(error=>this.notify(message(error)));}
 private togglePreserve():void{this.model.preserve=!this.model.preserve;this.model.changed();this.notify(this.model.preserve?'Transfers preserve file permissions and modification times.':'Transfers use private permissions and current modification time.');}
 handleKey(key:KeyEvent):void{
  const name=key.name.toLowerCase(),consume=()=>{key.preventDefault();key.stopPropagation();};if(this.menu.handleKey(key))return;
  if(this.panes.some(p=>p.filter.focused)&&!['tab','escape','f4','f5','f6','f7','f8','f9','f10','return'].includes(name)&&!(key.ctrl&&['l','r'].includes(name)))return;
  if(name==='escape'){consume();if(this.pane.filter.focused){this.state.filter='';this.model.changed();this.focus();}else this.hide();return;}
  if(name==='f10'&&!key.shift){consume();this.hide();return;}
  if(name==='tab'){consume();this.focus(this.queue.list.focused?this.active:1-this.active);return;}
  if(name==='f4'){consume();this.chooseServer();return;}
  if(name==='f9'){consume();this.queue.focus();return;}
  if(this.queue.list.focused){if(name==='c'||name==='r'||name==='delete'){consume();this.run(name==='c'?this.queue.cancel():name==='r'?this.queue.retry():this.queue.clear());}else if(name==='return'){consume();const job=this.queue.selected();if(job)this.actions.job(job);}return;}
  if(key.ctrl&&name==='l'){consume();this.actions.path();return;}if(key.ctrl&&name==='r'){consume();this.actions.refresh();return;}if(key.ctrl&&name==='f'){consume();this.pane.filter.focus();return;}
  if(key.ctrl&&name==='a'){consume();this.pane.selectAll();return;}
  if(key.meta&&name==='home'){consume();this.actions.home();return;}if(key.meta&&(name==='left'||name==='right')){consume();this.run(this.model.history(this.state,name==='right'));return;}
  if(name==='return'){consume();if(this.pane.filter.focused)this.focus();else this.actions.open();}
  else if(name==='backspace'){consume();this.actions.parent();}else if(name==='space'){consume();this.pane.toggle();}
  else if(key.shift&&(name==='up'||name==='down')){consume();const index=this.pane.list.getSelectedIndex()+(name==='up'?-1:1);this.pane.list.setSelectedIndex(index);this.pane.range(this.pane.list.getSelectedIndex());}
  else if(name==='f5'){consume();this.actions.transfer();}else if(name==='f6'||name==='f2'){consume();this.actions.rename();}else if(name==='f7'){consume();this.actions.mkdir();}else if(name==='f8'||name==='delete'){consume();this.actions.delete();}
  else if(name==='s'){consume();this.run(this.model.swap());}else if(name==='p'){consume();this.togglePreserve();}else if(name==='i'){consume();this.actions.metadata();}
  else if(key.shift&&name==='f10'){consume();this.showMenu(this.pane.root.x+2,this.pane.root.y+2);}
 }
 dispose():void{this.authentication.dispose();this.model.off('change',this.update);this.model.off('message',this.notify);this.model.dispose();}
}
