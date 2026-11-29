import test from "node:test";import assert from "node:assert/strict";
import {arrange,grid,splitPane,removePane,neighbor,type LayoutNode} from "./layout.js";

test("nested splits tile the canvas without overlaps and preserve unrelated pane IDs",()=>{
 let tree:LayoutNode={type:"pane",pane:1};tree=splitPane(tree,1,2,"vertical","right");tree=splitPane(tree,2,3,"horizontal","down");
 const result=arrange(tree,{x:1,y:2,width:99,height:25});assert.equal(result.panes.size,3);assert.equal(result.dividers.length,2);
 const occupied=new Set<string>();for(const rect of [...result.panes.values(),...result.dividers.map(d=>d.rect)])for(let y=rect.y;y<rect.y+rect.height;y++)for(let x=rect.x;x<rect.x+rect.width;x++){const cell=`${x},${y}`;assert.ok(!occupied.has(cell));occupied.add(cell);}
 assert.equal(occupied.size,99*25);
 const remaining=removePane(tree,2);assert.ok(remaining);assert.deepEqual([...arrange(remaining,{x:0,y:0,width:80,height:24}).panes.keys()],[1,3]);
});
test("grid focus neighbors and divider resize use real cell geometry",()=>{
 const tree=grid([1,2,3,4],"grid");const before=arrange(tree,{x:0,y:2,width:100,height:28});
 assert.equal(neighbor(before.panes,1,"right"),2);assert.equal(neighbor(before.panes,1,"down"),3);assert.equal(neighbor(before.panes,4,"up"),2);
 if(tree.type!=="split")throw new Error("Expected grid split");tree.ratio=.7;
 const after=arrange(tree,{x:0,y:2,width:100,height:28});assert.ok(after.panes.get(1)!.width>before.panes.get(1)!.width);assert.ok(after.panes.get(2)!.width<before.panes.get(2)!.width);
 assert.equal(removePane({type:"pane",pane:1},1),null);
});
