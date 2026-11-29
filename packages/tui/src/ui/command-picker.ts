import {BoxRenderable,TextRenderable,InputRenderable,InputRenderableEvents,SelectRenderable,type CliRenderer,type KeyEvent} from "@opentui/core";
import {context,palette} from "./controls.js";

export interface QuickCommand {id:string;label:string;hint?:string;keywords?:string;run:()=>void|Promise<unknown>;}
export interface PickerOptions {title?:string;placeholder?:string;emptyText?:string;footer?:string;dismiss?:()=>void;}

export class CommandPicker {
  readonly shade:BoxRenderable;
  readonly root:BoxRenderable;
  readonly search:InputRenderable;
  private list:SelectRenderable;
  private footer:TextRenderable;
  private empty:TextRenderable;
  private commands:QuickCommand[]=[];
  private results:QuickCommand[]=[];
  private mouseSelection=false;
  private options:PickerOptions={};
  constructor(private renderer:CliRenderer,private dismiss:()=>void,private error:(message:string)=>void){
    const ctx=context(renderer);
    this.shade=new BoxRenderable(ctx,{id:"command-shade",position:"absolute",left:0,top:0,width:"100%",height:"100%",zIndex:115,backgroundColor:"#0b0d10b3",visible:false,onMouseDown:event=>event.stopPropagation(),onMouseUp:event=>{event.stopPropagation();if(event.button===0)this.close();}});
    this.root=new BoxRenderable(ctx,{id:"command-picker",position:"absolute",width:72,height:17,zIndex:120,backgroundColor:palette.surface,border:true,borderColor:palette.amber,title:" Commands ",titleColor:palette.amber,visible:false});
    this.search=new InputRenderable(ctx,{id:"command-search",position:"absolute",left:1,top:1,width:66,placeholder:"Type an action, server or tab…",maxLength:128,textColor:palette.text,backgroundColor:palette.active,focusedBackgroundColor:palette.active});this.root.add(this.search);
    this.search.on(InputRenderableEvents.INPUT,()=>this.filter());
    this.search.placeholderColor=palette.muted;
    this.list=new SelectRenderable(ctx,{id:"command-list",position:"absolute",left:1,top:3,width:66,height:9,showDescription:false,showScrollIndicator:true,options:[],textColor:palette.text,selectedTextColor:palette.ink,backgroundColor:palette.surface,selectedBackgroundColor:palette.amber,onMouseDown:event=>{event.stopPropagation();this.mouseSelection=false;if(event.button!==0)return;const height=Math.max(1,this.list.height),selected=this.list.getSelectedIndex(),offset=Math.max(0,Math.min(selected-Math.floor(height/2),this.list.options.length-height)),index=offset+event.y-this.list.y;this.mouseSelection=index>=0&&index<this.results.length;if(this.mouseSelection)this.list.setSelectedIndex(index);},onMouseUp:event=>{event.stopPropagation();if(event.button===0&&this.mouseSelection){this.mouseSelection=false;this.execute();}}});this.root.add(this.list);
    this.empty=new TextRenderable(ctx,{id:"command-empty",position:"absolute",left:2,top:4,width:64,height:2,content:"No matching actions. Try a server name or “split”.",fg:palette.muted,visible:false,selectable:false});this.root.add(this.empty);
    this.footer=new TextRenderable(ctx,{position:"absolute",left:1,top:13,height:1,fg:palette.muted,content:"↑↓ choose · Enter run · Esc close",selectable:false});this.root.add(this.footer);
  }
  show(commands:QuickCommand[],options:PickerOptions={}):void{this.options=options;this.root.title=` ${options.title??"Commands"} `;this.search.placeholder=options.placeholder??"Type an action, server or tab…";this.empty.content=options.emptyText??"No matching actions. Try a server name or “split”.";this.footer.content=options.footer??"↑↓ choose · Enter run · Esc close";this.commands=commands;this.search.value="";this.root.visible=this.shade.visible=true;this.resize();this.filter();this.search.focus();}
  close(restore=true):void{const dismiss=this.options.dismiss??this.dismiss;this.options={};this.root.visible=this.shade.visible=false;if(restore)dismiss();}
  resize():void{
    const width=Math.max(32,Math.min(72,this.renderer.width-6)),height=Math.max(11,Math.min(17,this.renderer.height-5));
    this.root.width=width;this.root.height=height;this.root.left=Math.max(1,Math.floor((this.renderer.width-width)/2));this.root.top=Math.max(2,Math.floor((this.renderer.height-height)/3));
    this.search.width=this.list.width=width-4;this.list.height=height-7;this.empty.width=width-6;this.footer.width=width-4;this.footer.top=height-4;
  }
  handleKey(key:KeyEvent):void{
    const name=key.name.toLowerCase();
    if(["escape","return","up","down","pageup","pagedown","tab"].includes(name)){
      key.preventDefault();key.stopPropagation();
      if(name==="escape")this.close();else if(name==="return")this.execute();else if(name==="up"||name==="pageup")this.list.moveUp(name==="pageup"?5:1);else if(name==="down"||name==="pagedown")this.list.moveDown(name==="pagedown"?5:1);
    }
    if(this.root.visible&&!this.search.focused)this.search.focus();
  }
  private filter():void{
    const words=this.search.value.trim().toLocaleLowerCase().split(/\s+/u);
    this.results=this.commands.filter(command=>words.every(word=>`${command.label} ${command.keywords??""}`.toLocaleLowerCase().includes(word)));
    this.list.options=this.results.map(command=>({name:` ${command.label}${command.hint?"   "+command.hint:""}`,description:"",value:command.id}));this.list.setSelectedIndex(0);this.empty.visible=this.results.length===0;
  }
  private execute():void{
    const command=this.results[this.list.getSelectedIndex()];if(!command)return;
    this.close();Promise.resolve().then(()=>command.run()).catch(error=>this.error(error instanceof Error?error.message:"The action could not be completed."));
  }
}
