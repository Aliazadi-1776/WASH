import {BoxRenderable,TextRenderable,type CliRenderer} from "@opentui/core";
import {context,palette} from "./controls.js";
export interface TabItem {id:number;label:string;failed:boolean;}
export class TabStrip {
  readonly root:BoxRenderable;
  private items=new Map<number,TextRenderable>();
  private add:TextRenderable;
  private previous:TextRenderable;
  private next:TextRenderable;
  private start=0;
  constructor(private renderer:CliRenderer,private select:(id:number)=>void,private close:(id:number)=>void,newTab:()=>void,private menu:(id:number,x:number,y:number)=>void){
    const ctx=context(renderer);this.root=new BoxRenderable(ctx,{id:"tab-strip",position:"absolute",top:1,left:0,width:"100%",height:1,backgroundColor:palette.ink});
    this.add=new TextRenderable(ctx,{id:"new-tab",position:"absolute",top:0,height:1,width:7,content:" + New ",fg:palette.muted,selectable:false,onMouseDown:(e)=>{if(e.button===0){e.stopPropagation();newTab();}}});
    this.add.onMouseOver=()=>{this.add.fg=palette.amber;this.add.bg=palette.active;};this.add.onMouseOut=()=>{this.add.fg=palette.muted;this.add.bg=palette.ink;};
    this.previous=new TextRenderable(ctx,{id:"previous-tab",position:"absolute",left:0,top:0,height:1,width:2,content:"‹ ",fg:palette.amber,visible:false,selectable:false});
    this.next=new TextRenderable(ctx,{id:"next-tab",position:"absolute",top:0,height:1,width:2,content:" ›",fg:palette.amber,visible:false,selectable:false});
    this.root.add(this.previous);this.root.add(this.next);this.root.add(this.add);
  }
  update(tabs:TabItem[],active:number,width:number):void{
    const valid=new Set(tabs.map(t=>t.id));
    for(const [id,view]of this.items){if(!valid.has(id)){this.root.remove(view);view.destroy();this.items.delete(id);}}
    const tabWidth=width>=100?24:20;
    const count=Math.max(1,Math.floor((width-12)/(tabWidth+1))),index=Math.max(0,tabs.findIndex(t=>t.id===active));
    if(index<this.start)this.start=index;if(index>=this.start+count)this.start=index-count+1;
    this.start=Math.max(0,Math.min(this.start,tabs.length-count));
    for(const tab of tabs){
      let view=this.items.get(tab.id);
      if(!view){
        view=new TextRenderable(context(this.renderer),{id:`tab-${tab.id}`,position:"absolute",top:0,height:1,width:16,wrapMode:"none",selectable:false});
        const item=view;
        item.onMouseDown=(event)=>{event.stopPropagation();if(event.button===1||(event.button===0&&event.x>=item.x+item.width-3))this.close(tab.id);else if(event.button===0)this.select(tab.id);else if(event.button===2)this.menu(tab.id,event.x,event.y);};
        this.items.set(tab.id,item);this.root.add(item);
      }
      view.visible=false;
    }
    let x=2;
    for(const tab of tabs.slice(this.start,this.start+count)){
      const view=this.items.get(tab.id)!;view.left=x;view.width=Math.min(tabWidth,Math.max(8,width-12));view.visible=true;
      const ordinal=tabs.indexOf(tab)+1,prefix=` ${tab.failed?"!":ordinal} `,limit=view.width-prefix.length-3;
      const characters=Array.from(tab.label),name=characters.length>limit?characters.slice(0,Math.max(1,limit-1)).join("")+"…":tab.label;
      view.content=(prefix+name).padEnd(view.width-3)+" × ";view.fg=tab.id===active?palette.ink:tab.failed?palette.error:palette.muted;view.bg=tab.id===active?palette.amber:palette.surface;view.attributes=tab.id===active?1:0;x+=view.width+1;
    }
    this.add.left=Math.min(x,width-7);this.previous.visible=this.start>0;this.next.visible=this.start+count<tabs.length;this.next.left=Math.max(0,this.add.left as number-2);
    this.previous.onMouseDown=(e)=>{if(e.button===0&&index>0){e.stopPropagation();this.select(tabs[index-1]!.id);}};
    this.next.onMouseDown=(e)=>{if(e.button===0&&index<tabs.length-1){e.stopPropagation();this.select(tabs[index+1]!.id);}};
  }
}
