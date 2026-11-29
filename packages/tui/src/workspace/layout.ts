export type Axis = "vertical" | "horizontal";
export type LayoutNode = {type:"pane";pane:number} | {type:"split";id:string;axis:Axis;ratio:number;first:LayoutNode;second:LayoutNode};
export interface Rect {x:number;y:number;width:number;height:number;}
export interface Divider {node:Extract<LayoutNode,{type:"split"}>;area:Rect;rect:Rect;}
/** Resize the closest matching split, growing the focused side for positive amounts. */
export function resizeFocused(node:LayoutNode,pane:number,axis:Axis,amount:number):boolean{
  const path:{node:Extract<LayoutNode,{type:"split"}>;first:boolean}[]=[];
  function find(current:LayoutNode):boolean{
    if(current.type==="pane")return current.pane===pane;
    path.push({node:current,first:true});if(find(current.first))return true;path.pop();
    path.push({node:current,first:false});if(find(current.second))return true;path.pop();return false;
  }
  if(!find(node))return false;
  for(let i=path.length-1;i>=0;i--){const branch=path[i]!;if(branch.node.axis!==axis)continue;const before=branch.node.ratio;branch.node.ratio=Math.max(.15,Math.min(.85,before+(branch.first?amount:-amount)));return branch.node.ratio!==before;}return false;
}
export function arrange(node:LayoutNode,area:Rect):{panes:Map<number,Rect>;dividers:Divider[]} {
  const panes=new Map<number,Rect>(),dividers:Divider[]=[];
  function visit(current:LayoutNode,rect:Rect):void {
    if(current.type==="pane"){panes.set(current.pane,rect);return;}
    const vertical=current.axis==="vertical",available=Math.max(0,(vertical?rect.width:rect.height)-1);
    let first=Math.round(available*current.ratio);
    first=available>=2?Math.max(1,Math.min(available-1,first)):Math.max(0,Math.min(available,first));
    const a={...rect},b={...rect},line={...rect};
    if(vertical){a.width=first;line.x+=first;line.width=1;b.x+=first+1;b.width=Math.max(0,available-first);}
    else{a.height=first;line.y+=first;line.height=1;b.y+=first+1;b.height=Math.max(0,available-first);}
    dividers.push({node:current,area:rect,rect:line});visit(current.first,a);visit(current.second,b);
  }
  visit(node,area);return {panes,dividers};
}
export function splitPane(node:LayoutNode,pane:number,next:number,axis:Axis,id:string):LayoutNode {
  if(node.type==="pane")return node.pane===pane?{type:"split",id,axis,ratio:0.5,first:node,second:{type:"pane",pane:next}}:node;
  return {...node,first:splitPane(node.first,pane,next,axis,id),second:splitPane(node.second,pane,next,axis,id)};
}
export function removePane(node:LayoutNode,pane:number):LayoutNode|null {
  if(node.type==="pane")return node.pane===pane?null:node;
  const first=removePane(node.first,pane),second=removePane(node.second,pane);
  return first&&second?{...node,first,second}:first??second;
}
export function grid(panes:readonly number[],id:string):LayoutNode {
  if(panes.length!==4)throw new Error("A grid needs four panes.");
  const leaf=(index:number):LayoutNode=>({type:"pane",pane:panes[index]!});
  return {type:"split",id,axis:"vertical",ratio:0.5,first:{type:"split",id:id+"-left",axis:"horizontal",ratio:0.5,first:leaf(0),second:leaf(2)},second:{type:"split",id:id+"-right",axis:"horizontal",ratio:0.5,first:leaf(1),second:leaf(3)}};
}
export function neighbor(panes:Map<number,Rect>,active:number,direction:"left"|"right"|"up"|"down"):number|undefined {
  const origin=panes.get(active);if(!origin)return;
  const x=origin.x+origin.width/2,y=origin.y+origin.height/2;
  let best:number|undefined,score=Infinity;
  for(const [id,rect]of panes){if(id===active)continue;const dx=rect.x+rect.width/2-x,dy=rect.y+rect.height/2-y;
    if((direction==="left"&&dx>=0)||(direction==="right"&&dx<=0)||(direction==="up"&&dy>=0)||(direction==="down"&&dy<=0))continue;
    const horizontal=direction==="left"||direction==="right",candidate=Math.abs(horizontal?dx:dy)+3*Math.abs(horizontal?dy:dx);
    if(candidate<score){score=candidate;best=id;}
  }
  return best;
}
