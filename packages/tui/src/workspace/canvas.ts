import {BoxRenderable,TextRenderable,type CliRenderer} from "@opentui/core";
import {context,palette} from "../ui/controls.js";
import {arrange,type Divider,type Rect} from "./layout.js";
import type {SessionView} from "./session.js";
import type {Workspace} from "./workspace.js";

/** Geometry and mouse hit regions; terminal bytes remain inside SessionView. */
export class WorkspaceCanvas {
  private labels=new Map<number,{header:TextRenderable;close:TextRenderable}>();
  private handles=new Map<string,BoxRenderable>();
  private currentDividers=new Map<string,Divider>();
  positions=new Map<number,Rect>();
  constructor(private renderer:CliRenderer,private root:BoxRenderable,private focus:(pane:number,preserveSelection?:boolean)=>void,private close:(pane:number)=>void,private resize:()=>void,private zoom:(pane:number)=>void){}
  mount(view:SessionView):void {
    const ctx=context(this.renderer);
    let clickedAt=0;
    const header=new TextRenderable(ctx,{id:`pane-${view.id}`,position:"absolute",height:1,fg:palette.muted,bg:palette.surface,selectable:false,wrapMode:"none",onMouseDown:(event)=>{if(event.button===0){event.stopPropagation();this.focus(view.id);const now=Date.now();if(clickedAt&&now-clickedAt<350){clickedAt=0;this.zoom(view.id);}else clickedAt=now;}}});
    const close=new TextRenderable(ctx,{id:`close-pane-${view.id}`,position:"absolute",height:1,width:3,content:" × ",fg:palette.muted,bg:palette.surface,selectable:false,onMouseDown:(event)=>{if(event.button===0){event.stopPropagation();this.close(view.id);}}});
    this.labels.set(view.id,{header,close});this.root.add(view.terminal);this.root.add(header);this.root.add(close);
    view.terminal.on("focused",()=>this.focus(view.id,true));
  }
  remove(view:SessionView):void {
    const label=this.labels.get(view.id);
    for(const item of [view.terminal,...(label?[label.header,label.close]:[])]){this.root.remove(item);item.destroy();}
    this.labels.delete(view.id);
  }
  render(groups:Iterable<Workspace>,active:Workspace,formVisible:boolean,offset=0):void {
    for(const group of groups)if(group.id!==active.id)for(const pane of group.panes.values()){pane.terminal.visible=false;const labels=this.labels.get(pane.id);if(labels){labels.header.visible=false;labels.close.visible=false;}}
    for(const handle of this.handles.values())handle.visible=false;
    const area={x:1+offset,y:2,width:Math.max(1,Math.min(999,this.renderer.width-2-offset)),height:Math.max(1,Math.min(250,this.renderer.height-3))};
    const original=arrange(active.layout,area),layout=active.zoomed?arrange({type:"pane",pane:active.focused},area):original;this.positions=original.panes;this.currentDividers=new Map(layout.dividers.map(d=>[d.node.id,d]));
    for(const [id,pane]of active.panes)if(!layout.panes.has(id)){pane.terminal.visible=false;const labels=this.labels.get(id)!;labels.header.visible=labels.close.visible=false;}
    const multiple=active.panes.size>1;
    for(const [id,rect]of layout.panes){
      const pane=active.panes.get(id);if(!pane)continue;const labels=this.labels.get(id)!;
      const usable=rect.width>=12&&rect.height>=(multiple?4:1);
      pane.terminal.left=rect.x;pane.terminal.top=rect.y+(multiple?1:0);pane.terminal.width=Math.max(1,rect.width);pane.terminal.height=Math.max(1,rect.height-(multiple?1:0));
      pane.terminal.visible=usable&&!!pane.connection&&!(formVisible&&id===active.focused);
      labels.header.left=rect.x;labels.header.top=rect.y;labels.header.width=Math.max(1,rect.width-3);labels.header.visible=multiple;
      labels.close.left=rect.x+Math.max(0,rect.width-3);labels.close.top=rect.y;labels.close.visible=multiple&&rect.width>=6;
      const state=pane.bridge.status.state==="ssh_running"?"SSH":pane.bridge.status.state;
      const ordinal=[...active.panes.keys()].indexOf(id)+1;
      labels.header.content=usable?` ${id===active.focused?"▸":" "} ${ordinal} · ${pane.connection?.target??"Click to connect"}  /  ${state}${active.zoomed?"  [zoomed · double-click to restore]":" · double-click to zoom"}`:" Enlarge terminal";
      labels.header.fg=id===active.focused?palette.amber:palette.muted;labels.header.bg=id===active.focused?palette.active:palette.surface;labels.close.bg=labels.header.bg;labels.close.fg=id===active.focused?palette.amber:palette.muted;
    }
    for(const divider of layout.dividers){
      let handle=this.handles.get(divider.node.id);
      if(!handle){const id=divider.node.id;
        handle=new BoxRenderable(context(this.renderer),{id:`divider-${id}`,position:"absolute",zIndex:5,backgroundColor:palette.rule,onMouseDown:(event)=>{event.stopPropagation();},onMouseDrag:(event)=>{event.stopPropagation();const current=this.currentDividers.get(id);if(!current)return;const vertical=current.node.axis==="vertical";const amount=(vertical?event.x-current.area.x:event.y-current.area.y)/Math.max(1,(vertical?current.area.width:current.area.height)-1);current.node.ratio=Math.max(.15,Math.min(.85,amount));this.resize();}});
        this.handles.set(id,handle);this.root.add(handle);
      }
      handle.left=divider.rect.x;handle.top=divider.rect.y;handle.width=divider.rect.width;handle.height=divider.rect.height;handle.visible=true;
    }
    // Remove obsolete hit regions instead of retaining every historical split.
    for(const [id,handle]of this.handles){if(!this.currentDividers.has(id)){this.root.remove(handle);handle.destroy();this.handles.delete(id);}}
  }
}
