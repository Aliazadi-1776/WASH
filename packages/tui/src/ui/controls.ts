import { BoxRenderable, TextRenderable, type CliRenderer, type RenderContext,type KeyEvent } from "@opentui/core";

export const palette = { ink: "#0b0d10", surface: "#111820", active: "#1a2733", rule: "#2a3845", text: "#e7ebef", muted: "#8b9aaa", amber: "#e7a64b", error: "#e58d88" } as const;
export const context = (renderer: CliRenderer): RenderContext => renderer as unknown as RenderContext;
export interface Action { label: string; run: () => void; }

export class Toolbar {
  readonly root: BoxRenderable;
  readonly overflow:ActionMenu;
  private labels: TextRenderable[];
  private more:TextRenderable;
  private positions:number[]=[];
  constructor(private renderer: CliRenderer, actions: Action[]) {
    const ctx = context(renderer);
    this.root = new BoxRenderable(ctx, { id: "toolbar", position: "absolute", top: 0, left: 0, height: 1, width: "100%", backgroundColor: palette.surface });
    this.root.add(new TextRenderable(ctx, { left: 1, top: 0, position: "absolute", content: " WASH ", fg: palette.ink, bg:palette.amber, attributes: 1, height: 1, selectable: false }));
    let x = 9;
    this.overflow=new ActionMenu(renderer,actions,"toolbar-more-menu");
    this.labels = actions.map((action) => {
      const primary=action.label==="Connect";
      const label = new TextRenderable(ctx, { id: `action-${action.label.toLowerCase().replaceAll(" ", "-")}`, position: "absolute", left: x, top: 0, width: action.label.length + 2, height: 1, content: ` ${action.label} `, fg: primary?palette.amber:palette.text, bg: primary?palette.active:palette.surface, selectable: false, wrapMode: "none", onMouseDown: (event) => { if (event.button === 0) { event.stopPropagation(); action.run(); } } });
      label.onMouseOver=()=>{label.bg=primary?palette.amber:palette.active;label.fg=primary?palette.ink:palette.text;};
      label.onMouseOut=()=>{label.bg=primary?palette.active:palette.surface;label.fg=primary?palette.amber:palette.text;};
      this.positions.push(x);x += action.label.length + 3;
      this.root.add(label); return label;
    });
    this.more=new TextRenderable(ctx,{id:"action-more",position:"absolute",top:0,height:1,width:6,content:" More ",fg:palette.amber,selectable:false,visible:false,onMouseDown:event=>{if(event.button===0){event.stopPropagation();this.overflow.show(this.more.x,2,renderer.width,renderer.height);}}});this.root.add(this.more);
  }
  resize(width: number): void {
    const required=this.labels.at(-1),allFit=!!required&&this.positions.at(-1)!+required.width<=width;
    this.more.visible=!allFit;this.more.left=Math.max(7,width-7);
    for(const [i,label] of this.labels.entries()){label.left=this.positions[i]!;label.visible=this.positions[i]!+label.width<=(allFit?width:width-8);}
    if(width<40&&this.more.visible)this.more.left=Math.max(5,width-6);
    if(this.overflow.root.visible)this.overflow.show(this.more.x,2,this.renderer.width,this.renderer.height);
  }
}

export class ActionMenu {
  readonly root: BoxRenderable;
  private preferredWidth:number;
  private selected=0;
  constructor(renderer: CliRenderer, private actions: Action[], id = "context-menu") {
    const ctx = context(renderer);
    const width=Math.min(48,Math.max(30,...actions.map(action=>action.label.length+4)));
    this.preferredWidth=width;
    this.root = new BoxRenderable(ctx, { id, position: "absolute", zIndex: 100, width, height: actions.length + 2, backgroundColor: palette.surface, border: true, borderColor: palette.rule, visible: false });
    for (const [i, action] of actions.entries()) {
      const item=new TextRenderable(ctx, { id: `${id}-item-${i}`, position: "absolute", left: 0, top: i, width: width-2, height: 1, content: ` ${action.label}`, fg: palette.text, selectable: false, wrapMode: "none", onMouseDown: (event) => { event.stopPropagation(); }, onMouseUp: (event) => { event.stopPropagation(); if (event.button === 0) { this.hide(); action.run(); } } });
      item.onMouseOver=()=>{this.selected=i;this.highlight();};this.root.add(item);
    }
  }
  show(x: number, y: number, width: number, height: number): void {
    const menuWidth=Math.min(this.preferredWidth,Math.max(20,width-2));this.root.width=menuWidth;for(const item of this.root.getChildren())item.width=menuWidth-2;
    this.root.left = Math.max(0, Math.min(x, width - menuWidth)); this.root.top = Math.max(1, Math.min(y, height - this.root.height - 1)); this.root.visible = true;
    this.selected=0;this.highlight();
  }
  hide(): void { this.root.visible = false; }
  handleKey(key:KeyEvent):boolean{
    if(!this.root.visible)return false;key.preventDefault();key.stopPropagation();const name=key.name.toLowerCase();
    if(name==="escape")this.hide();else if(name==="return"){const action=this.actions[this.selected];this.hide();action?.run();}
    else if(name==="up"||name==="down"||name==="tab"){this.selected=(this.selected+((name==="up"||key.shift)?-1:1)+this.actions.length)%this.actions.length;this.highlight();}return true;
  }
  private highlight():void{this.root.getChildren().forEach((child,i)=>{const item=child as TextRenderable;item.bg=i===this.selected?palette.active:palette.surface;item.fg=i===this.selected?palette.amber:palette.text;});}
}
