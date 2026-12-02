import {BoxRenderable,ScrollBoxRenderable,TextRenderable,InputRenderableEvents,type CliRenderer,type KeyEvent} from '@opentui/core';
import {context,palette} from '../ui/controls.js';
import {SecretInput} from '../ui/secret-input.js';
import type {FileEvent} from './schema.js';
import {FileModel,message} from './model.js';
type Prompt=Extract<FileEvent,{kind:'auth'}>;
export class FileAuthentication {
 readonly root:BoxRenderable;readonly shade:BoxRenderable;readonly secret:SecretInput;
 private scroll:ScrollBoxRenderable;private title:TextRenderable;private body:TextRenderable;private error:TextRenderable;private cancelButton:TextRenderable;private continueButton:TextRenderable;
 private prompts:Prompt[]=[];private current:Prompt|undefined;private selected=1;private busy=false;
 constructor(private renderer:CliRenderer,private model:FileModel,private focus:()=>void,private notify:(message:string)=>void){
  const ctx=context(renderer);
  this.shade=new BoxRenderable(ctx,{id:'files-auth-shade',position:'absolute',left:0,top:0,width:'100%',height:'100%',zIndex:179,backgroundColor:'#0b0d10b3',visible:false,onMouseDown:e=>e.stopPropagation(),onMouseUp:e=>e.stopPropagation()});
  this.root=new BoxRenderable(ctx,{id:'files-auth',position:'absolute',width:78,height:20,zIndex:180,border:true,borderColor:palette.amber,backgroundColor:palette.surface,focusable:true,visible:false});
  this.title=new TextRenderable(ctx,{id:'files-auth-title',position:'absolute',left:2,top:0,height:1,fg:palette.amber,attributes:1,selectable:false});this.root.add(this.title);
  this.scroll=new ScrollBoxRenderable(ctx,{id:'files-auth-scroll',position:'absolute',left:2,top:2,width:70,height:10,scrollX:false,scrollY:true});this.root.add(this.scroll);this.body=new TextRenderable(ctx,{id:'files-auth-prompt',width:'100%',fg:palette.text,selectable:false,wrapMode:'word'});this.scroll.add(this.body);
  this.secret=new SecretInput(ctx,{id:'files-auth-secret',position:'absolute',left:2,top:12,width:70,placeholder:'Password / passphrase · kept only for this prompt',textColor:palette.text,placeholderColor:palette.muted,backgroundColor:palette.ink},()=>{},()=>{this.error.content='At most 1023 UTF-8 bytes; no control characters.';});this.secret.on(InputRenderableEvents.ENTER,()=>{void this.answer(true);});this.root.add(this.secret);
  this.error=new TextRenderable(ctx,{id:'files-auth-error',position:'absolute',left:2,top:14,width:70,height:2,fg:palette.error,selectable:false});this.root.add(this.error);
  this.cancelButton=new TextRenderable(ctx,{id:'files-auth-cancel',position:'absolute',left:2,top:17,height:1,content:' Cancel [Esc] ',selectable:false,onMouseDown:e=>{e.stopPropagation();if(e.button===0)void this.answer(false);}});this.root.add(this.cancelButton);
  this.continueButton=new TextRenderable(ctx,{id:'files-auth-continue',position:'absolute',left:19,top:17,height:1,content:' Continue ',selectable:false,onMouseDown:e=>{e.stopPropagation();if(e.button===0)void this.answer(true);}});this.root.add(this.continueButton);
  model.on('auth',this.event);
 }
 private event=(event:FileEvent):void=>{if(event.kind==='auth'){this.prompts.push(event);if(!this.model.visible)this.notify('SFTP needs authentication. Open Files with F12 F to answer.');}else if(event.kind==='auth_closed'){this.prompts=this.prompts.filter(p=>p.prompt!==event.prompt);if(this.current?.prompt===event.prompt)this.hide();}this.showPending();};
 showPending():void{if(this.current||!this.model.visible)return;const prompt=this.prompts[0];if(!prompt)return;this.current=prompt;this.busy=false;this.error.content='';this.secret.clearSecret();this.title.content=`Files authentication · ${this.model.label(prompt.context)}`;this.body.content=prompt.text;this.scroll.scrollTop=0;this.secret.visible=prompt.input==='secret';this.selected=prompt.input==='secret'?0:1;this.root.visible=this.shade.visible=true;this.resize();this.style();if(this.secret.visible)this.secret.focus();else this.root.focus();}
 private hide():void{this.secret.clearSecret();this.current=undefined;this.root.visible=this.shade.visible=false;this.busy=false;if(this.model.visible)this.focus();}
 suspend():void{this.secret.clearSecret();this.current=undefined;this.root.visible=this.shade.visible=false;this.busy=false;}
 resize():void{const width=Math.max(34,Math.min(78,this.renderer.width-2));this.root.width=width;const height=Math.min(20,this.renderer.height-2);this.root.height=height;this.root.left=Math.floor((this.renderer.width-width)/2);this.root.top=Math.max(1,Math.floor((this.renderer.height-height)/2));this.title.width=this.scroll.width=this.secret.width=this.error.width=width-6;const bottom=height-3;this.cancelButton.top=this.continueButton.top=bottom;this.error.top=bottom-3;this.secret.top=bottom-5;this.scroll.height=Math.max(4,bottom-7);}
 handleKey(key:KeyEvent):void{const name=key.name.toLowerCase();if(name==='pageup'||name==='pagedown'){key.preventDefault();key.stopPropagation();this.scroll.scrollBy({x:0,y:(name==='pageup'?-1:1)*Math.max(1,this.scroll.height-1)});return;}if(name==='escape'){key.preventDefault();key.stopPropagation();void this.answer(false);return;}if(this.busy){key.preventDefault();key.stopPropagation();return;}if(this.secret.visible&&this.secret.focused&&!['tab','return'].includes(name))return;key.preventDefault();key.stopPropagation();if(name==='tab'){const min=this.secret.visible?0:1;this.selected=(this.selected+(key.shift?-1:1)-min+3-min)%(3-min)+min;if(this.selected===0)this.secret.focus();else this.root.focus();this.style();}else if(name==='return')void this.answer(this.selected!==1);else if(!this.secret.visible&&(name==='y'||name==='n'))void this.answer(name==='y');}
 private style():void{for(const [index,button]of [[1,this.cancelButton],[2,this.continueButton]]as const){button.fg=this.selected===index?palette.ink:palette.text;button.bg=this.selected===index?palette.amber:palette.surface;}this.continueButton.content=this.current?.input==='confirm'?' Continue [Y] ':' Submit password ';}
 private async answer(accept:boolean):Promise<void>{if(!this.current||this.busy)return;this.busy=true;const prompt=this.current;const answer=accept?(prompt.input==='confirm'?'yes':this.secret.secret()):null;
  const pending=this.model.client.files({action:'auth_reply',prompt:prompt.prompt,answer});this.secret.clearSecret();this.prompts=this.prompts.filter(p=>p.prompt!==prompt.prompt);this.hide();this.showPending();try{await pending;}catch(error){this.notify(message(error));}
 }
 dispose():void{this.model.off('auth',this.event);this.secret.clearSecret();this.prompts=[];}
}
