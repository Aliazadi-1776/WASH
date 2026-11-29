import type {SessionView} from "./session.js";
import type {LayoutNode} from "./layout.js";

export class Workspace {
  readonly panes=new Map<number,SessionView>();
  name="New connection";
  customName=false;
  closing=false;
  zoomed=false;
  focused:number;
  layout:LayoutNode;
  constructor(readonly id:number,initial:SessionView){this.panes.set(initial.id,initial);this.focused=initial.id;this.layout={type:"pane",pane:initial.id};}
  get active():SessionView {const pane=this.panes.get(this.focused);if(!pane)throw new Error("No focused terminal pane.");return pane;}
}
