import {BoxRenderable,TextRenderable,InputRenderable,InputRenderableEvents,type CliRenderer} from "@opentui/core";
import {context,palette} from "./controls.js";
export class RenameDialog {
  readonly root:BoxRenderable;
  private input:InputRenderable;
  private title:TextRenderable;
  constructor(private renderer:CliRenderer,private save:(name:string)=>void,cancel:()=>void,id="rename-dialog"){
    const ctx=context(renderer);this.root=new BoxRenderable(ctx,{id,position:"absolute",zIndex:95,width:46,height:7,border:true,borderColor:palette.rule,backgroundColor:palette.surface,visible:false});
    this.title=new TextRenderable(ctx,{position:"absolute",left:1,top:0,height:1,content:"Rename tab",fg:palette.text,selectable:false});this.root.add(this.title);
    this.input=new InputRenderable(ctx,{id:id==="rename-dialog"?"rename-input":`${id}-input`,position:"absolute",left:1,top:2,width:40,maxLength:id==="rename-dialog"?64:4096,minLength:1,textColor:palette.text,backgroundColor:palette.ink});
    this.input.on(InputRenderableEvents.ENTER,()=>this.commit());this.root.add(this.input);
    for(const [label,left,run]of [[" Save ",2,()=>this.commit()],[" Cancel ",12,cancel]]as const)this.root.add(new TextRenderable(ctx,{position:"absolute",left,top:4,height:1,content:label,fg:palette.amber,selectable:false,onMouseDown:(e)=>{if(e.button===0){e.stopPropagation();run();}}}));
  }
  show(name:string,title="Rename tab"):void{this.title.content=title;this.input.value=name;this.root.left=Math.max(0,Math.floor((this.renderer.width-46)/2));this.root.top=Math.max(1,Math.floor((this.renderer.height-7)/2));this.root.visible=true;this.input.focus();this.input.selectAll();}
  hide():void{this.root.visible=false;}
  focus():void{this.input.focus();}
  private commit():void{const name=this.input.value.trim();if(name){this.hide();this.save(name);}}
}
