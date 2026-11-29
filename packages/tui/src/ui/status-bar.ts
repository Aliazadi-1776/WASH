import {BoxRenderable,TextRenderable,type CliRenderer} from "@opentui/core";
import type {TerminalStatus} from "../terminal/bridge.js";
import {context,palette} from "./controls.js";

/** Process state and counts come from the workspace, never remote shell text. */
export class StatusBar extends BoxRenderable {
  private badge:TextRenderable;
  private message:TextRenderable;
  private counts:TextRenderable;
  private value="";
  private state:TerminalStatus["state"]="idle";
  private notice=false;
  private countText="";
  constructor(renderer:CliRenderer){
    const ctx=context(renderer);
    super(ctx,{id:"status",position:"absolute",left:0,height:1,width:"100%",backgroundColor:palette.surface});
    this.badge=new TextRenderable(ctx,{position:"absolute",left:0,top:0,width:11,height:1,fg:palette.ink,bg:palette.amber,selectable:false});
    this.message=new TextRenderable(ctx,{id:"status-message",position:"absolute",left:12,top:0,height:1,fg:palette.muted,wrapMode:"none",selectable:false});
    this.counts=new TextRenderable(ctx,{id:"workspace-counts",position:"absolute",top:0,height:1,fg:palette.muted,wrapMode:"none",selectable:false});
    this.add(this.badge);this.add(this.message);this.add(this.counts);
  }
  set content(value:string){this.value=value.trim();this.notice=true;this.message.content=this.value;this.layout(this.width);}
  get content():string{return this.value;}
  show(status:TerminalStatus,target:string|undefined,tabs:number,panes:number):void{
    this.state=status.state;this.notice=false;
    this.value=target?`${target} · ${status.state==="ssh_running"&&status.message.startsWith("SSH process running")?"OpenSSH running · sign-in in terminal":status.message}`:"Enter a host or SSH alias to start";
    this.message.content=this.value;this.setCounts(tabs,panes);
  }
  setCounts(tabs:number,panes:number):void{this.countText=` ${tabs} tab${tabs===1?"":"s"} · ${panes} pane${panes===1?"":"s"} `;this.counts.content=this.countText;this.layout(this.width);}
  layout(width:number):void{
    this.width=width;
    const labels={idle:"READY",starting:"STARTING",ssh_running:"SSH RUNNING",exited:"EXITED",failed:"FAILED",closing:"CLOSING"};
    const label=this.notice?"INFO":labels[this.state];this.badge.content=` ${label} `.padEnd(13);this.badge.width=Math.min(13,width);
    this.badge.bg=!this.notice&&(this.state==="failed"||this.state==="exited")?palette.error:this.notice?palette.active:palette.amber;this.badge.fg=this.notice?palette.amber:palette.ink;
    const countWidth=this.countText.length;
    this.counts.visible=!this.notice&&width>=64;this.counts.width=countWidth;this.counts.left=Math.max(14,width-countWidth-1);
    this.message.left=14;this.message.width=Math.max(1,width-15-(this.counts.visible?countWidth+1:0));
  }
}
