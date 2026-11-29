import {BoxRenderable,TextRenderable,type CliRenderer,type KeyEvent} from "@opentui/core";
import type {ClipboardProblem} from "./clipboard.js";
import {context,palette} from "./controls.js";

export class ClipboardAccessDialog {
  readonly root:BoxRenderable;
  readonly shade:BoxRenderable;
  private body:TextRenderable;
  private buttons:TextRenderable[]=[];
  private problem:ClipboardProblem|undefined;
  private busy=false;
  private selected=0;
  constructor(private renderer:CliRenderer,private retry:(problem:ClipboardProblem)=>Promise<void>,private ask:(problem:ClipboardProblem)=>Promise<void>,private cancel:()=>void,private notify:(message:string)=>void){
    const ctx=context(renderer);
    this.shade=new BoxRenderable(ctx,{id:"clipboard-shade",position:"absolute",left:0,top:0,width:"100%",height:"100%",zIndex:130,backgroundColor:"#0b0d10b3",visible:false,onMouseDown:e=>e.stopPropagation(),onMouseUp:e=>{e.stopPropagation();}});
    this.root=new BoxRenderable(ctx,{id:"clipboard-access",position:"absolute",zIndex:140,width:74,height:17,border:true,borderColor:palette.amber,title:" Clipboard access ",titleColor:palette.amber,backgroundColor:palette.surface,focusable:true,visible:false});
    this.body=new TextRenderable(ctx,{id:"clipboard-access-message",position:"absolute",left:2,top:1,width:68,height:8,fg:palette.text,selectable:false});this.root.add(this.body);
    const actions=[{id:"retry",label:" Retry [R] ",run:()=>{void this.run(false);}},{id:"ask",label:" Ask terminal [A] ",run:()=>{void this.run(true);}},{id:"manual",label:" Terminal menu [T] ",run:()=>this.manual()},{id:"close",label:" Close [Esc] ",run:()=>this.close()}];
    for(const [i,action]of actions.entries()){
      const button=new TextRenderable(ctx,{id:`clipboard-${action.id}`,position:"absolute",left:2,top:10+i,height:1,content:action.label,fg:palette.text,selectable:false,onMouseDown:e=>e.stopPropagation(),onMouseUp:e=>{e.stopPropagation();if(e.button===0)action.run();}});this.buttons.push(button);this.root.add(button);
    }
  }
  show(problem:ClipboardProblem):void{this.problem=problem;this.busy=false;this.selected=0;const action=problem.operation==="paste"?"Paste":"Copy";this.body.content=`${problem.message}\n\nRetry desktop access, or ask this terminal for ${problem.operation==="paste"?"clipboard text":"copy access"}.\nA supported terminal may show its own permission prompt.\nWASH cannot grant or bypass your desktop permissions.\n\nTerminal ${action}: close this window, then Shift+right click → ${action}.`;this.root.visible=this.shade.visible=true;this.resize();this.style();this.root.focus();}
  hide():void{const target=this.problem?.target;this.root.visible=this.shade.visible=false;this.problem=undefined;this.busy=false;if(target&&!target.isDestroyed)target.focus();}
  close():void{this.cancel();this.hide();}
  resize():void{const width=Math.max(34,Math.min(74,this.renderer.width-4));this.root.width=width;this.root.left=Math.max(1,Math.floor((this.renderer.width-width)/2));this.root.top=Math.max(2,Math.floor((this.renderer.height-17)/2));this.body.width=width-6;}
  handleKey(key:KeyEvent):void{
    key.preventDefault();key.stopPropagation();const name=key.name.toLowerCase();
    if(name==="escape"){this.close();return;}
    if(this.busy)return;
    if(name==="tab"||name==="up"||name==="down"){this.selected=(this.selected+((key.shift||name==="up")?-1:1)+4)%4;this.style();}
    else if(name==="r")void this.run(false);else if(name==="a")void this.run(true);else if(name==="t")this.manual();
    else if(name==="return"){if(this.selected===0)void this.run(false);else if(this.selected===1)void this.run(true);else if(this.selected===2)this.manual();else this.close();}
  }
  private manual():void{const action=this.problem?.operation==="copy"?"Copy":"Paste";this.close();this.notify(`Use your terminal's ${action} shortcut or Shift+right click → ${action}.`);}
  private style():void{this.buttons.forEach((button,i)=>{button.fg=i===this.selected?palette.ink:palette.text;button.bg=i===this.selected?palette.amber:palette.surface;});}
  private async run(terminal:boolean):Promise<void>{if(this.busy||!this.problem)return;this.busy=true;const problem=this.problem;this.body.content=terminal?"Waiting for your terminal…\n\nApprove its clipboard prompt if one appears.\nSome terminals do not support this request.\n\nEscape cancels; no clipboard text is stored or logged.":"Retrying desktop clipboard access…";try{await (terminal?this.ask(problem):this.retry(problem));}finally{this.busy=false;}}
}
