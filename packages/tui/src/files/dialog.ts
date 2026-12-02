import {BoxRenderable,ScrollBoxRenderable,TextRenderable,InputRenderable,InputRenderableEvents,type CliRenderer,type KeyEvent} from '@opentui/core';
import {context,palette} from '../ui/controls.js';
import {message} from './model.js';
export interface FileAction {label:string;key:string;run:(value:string)=>Promise<void>|void}
export class FileDialog {
 readonly root:BoxRenderable;readonly shade:BoxRenderable;readonly input:InputRenderable;
 private scroll:ScrollBoxRenderable;private title:TextRenderable;private body:TextRenderable;private error:TextRenderable;private buttons:TextRenderable[]=[];private actions:FileAction[]=[];private selected=0;private busy=false;private generation=0;
 constructor(private renderer:CliRenderer,private done:()=>void){
  const ctx=context(renderer);this.shade=new BoxRenderable(ctx,{id:'files-dialog-shade',position:'absolute',left:0,top:0,width:'100%',height:'100%',zIndex:159,backgroundColor:'#0b0d10b3',visible:false,onMouseDown:e=>e.stopPropagation(),onMouseUp:e=>e.stopPropagation()});
  this.root=new BoxRenderable(ctx,{id:'files-dialog',position:'absolute',width:76,height:18,zIndex:160,border:true,borderColor:palette.amber,backgroundColor:palette.surface,focusable:true,visible:false});
  this.title=new TextRenderable(ctx,{id:'files-dialog-title',position:'absolute',left:2,top:0,height:1,fg:palette.amber,attributes:1,selectable:false});this.root.add(this.title);
  this.scroll=new ScrollBoxRenderable(ctx,{id:'files-dialog-scroll',position:'absolute',left:2,top:2,width:68,height:9,scrollX:false,scrollY:true});this.root.add(this.scroll);this.body=new TextRenderable(ctx,{id:'files-dialog-body',width:'100%',fg:palette.text,selectable:false,wrapMode:'word'});this.scroll.add(this.body);
  this.input=new InputRenderable(ctx,{id:'files-dialog-input',position:'absolute',left:2,top:11,width:68,maxLength:4096,placeholder:'Enter a name or path',textColor:palette.text,placeholderColor:palette.muted,backgroundColor:palette.ink,visible:false});this.input.on(InputRenderableEvents.ENTER,()=>{if(this.input.visible)void this.execute(this.actions.length-1);});this.root.add(this.input);
  this.error=new TextRenderable(ctx,{id:'files-dialog-error',position:'absolute',left:2,top:13,width:68,height:2,fg:palette.error,selectable:false});this.root.add(this.error);
  for(let n=0;n<4;n++){const button=new TextRenderable(ctx,{id:`files-dialog-button-${n}`,position:'absolute',left:2,top:16,height:1,selectable:false,onMouseDown:e=>{e.stopPropagation();if(e.button===0)void this.execute(n);}});this.buttons.push(button);this.root.add(button);}
 }
 show(title:string,body:string,actions:FileAction[],value?:string):void{
  this.generation++;this.title.content=title;this.body.content=body;this.scroll.scrollTop=0;this.error.content='';this.actions=actions;this.busy=false;this.selected=0;this.input.visible=value!==undefined;this.input.value=value??'';this.root.visible=this.shade.visible=true;this.resize();this.style();if(this.input.visible){this.input.focus();this.input.selectAll();}else this.root.focus();
 }
 hide():void{this.generation++;this.root.visible=this.shade.visible=false;this.input.value='';this.busy=false;this.done();}
 resize():void{const width=Math.max(34,Math.min(76,this.renderer.width-2));this.root.width=width;const height=Math.min(19,this.renderer.height-2);this.root.height=height;this.root.left=Math.max(0,Math.floor((this.renderer.width-width)/2));this.root.top=Math.max(1,Math.floor((this.renderer.height-height)/2));this.scroll.width=this.input.width=this.error.width=this.title.width=width-6;const bottom=height-2;this.buttons.forEach(b=>b.top=bottom);this.error.top=bottom-3;this.input.top=bottom-5;this.scroll.height=Math.max(3,bottom-7);}
 handleKey(key:KeyEvent):void{const name=key.name.toLowerCase();if(name==='pageup'||name==='pagedown'){key.preventDefault();key.stopPropagation();this.scroll.scrollBy({x:0,y:(name==='pageup'?-1:1)*Math.max(1,this.scroll.height-1)});return;}if(name==='escape'){key.preventDefault();key.stopPropagation();this.hide();return;}if(this.busy){key.preventDefault();key.stopPropagation();return;}if(this.input.visible&&this.input.focused&&!['tab','return'].includes(name))return;
  key.preventDefault();key.stopPropagation();if(name==='tab'||name==='left'||name==='right'){this.selected=(this.selected+((key.shift||name==='left')?-1:1)+this.actions.length)%this.actions.length;this.root.focus();this.style();}
  else if(name==='return')void this.execute(this.input.focused?this.actions.length-1:this.selected);else{const index=this.actions.findIndex(a=>a.key===name);if(index>=0)void this.execute(index);}
 }
 private style():void{let left=2;for(const [n,button]of this.buttons.entries()){const action=this.actions[n];button.visible=!!action;if(!action)continue;button.content=` ${action.label} `;button.left=left;left+=action.label.length+3;button.fg=n===this.selected?palette.ink:palette.text;button.bg=n===this.selected?palette.amber:palette.surface;}}
 private async execute(index:number):Promise<void>{const action=this.actions[index];if(!action||this.busy)return;const generation=this.generation;this.busy=true;this.error.content='Working…';try{await action.run(this.input.value);if(this.generation===generation)this.hide();}catch(error){if(this.generation===generation)this.error.content=message(error);}finally{if(this.generation===generation)this.busy=false;}}
}
