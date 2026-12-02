import {BoxRenderable,TextRenderable,type CliRenderer,type KeyEvent} from '@opentui/core';
import {context,palette} from './controls.js';
import {UpdateService} from '../update/service.js';
import {openRelease} from '../update/install.js';
export class UpdateDialog {
 readonly root:BoxRenderable;readonly shade:BoxRenderable;private body:TextRenderable;private buttons:TextRenderable[]=[];private selected=0;private busy=false;
 constructor(private renderer:CliRenderer,readonly service:UpdateService,private sessions:()=>number,private close:()=>void,private quit:()=>void,private notify:(message:string)=>void){
  const ctx=context(renderer);
  this.shade=new BoxRenderable(ctx,{id:'update-shade',position:'absolute',left:0,top:0,width:'100%',height:'100%',zIndex:145,backgroundColor:'#0b0d10b3',visible:false,onMouseDown:e=>e.stopPropagation(),onMouseUp:e=>e.stopPropagation()});
  this.root=new BoxRenderable(ctx,{id:'updates',position:'absolute',zIndex:150,width:74,height:19,border:true,borderColor:palette.amber,title:' WASH Updates ',titleColor:palette.amber,backgroundColor:palette.surface,focusable:true,visible:false});
  this.body=new TextRenderable(ctx,{id:'update-message',position:'absolute',left:2,top:1,width:68,height:10,fg:palette.text,selectable:false});this.root.add(this.body);
  for(const [i,id] of ['check','automatic','install','release','close'].entries()){
   const button=new TextRenderable(ctx,{id:`update-${id}`,position:'absolute',left:2,top:11+i,height:1,selectable:false,onMouseDown:e=>e.stopPropagation(),onMouseUp:e=>{e.stopPropagation();if(e.button===0)void this.run(i);}});this.buttons.push(button);this.root.add(button);
  }
  service.on('change',this.changed);
 }
 private changed=():void=>{this.render();if(this.service.phase==='ready'&&!this.root.visible)this.notify(`WASH ${this.service.release?.version} is ready. F12, then U: updates.`);};
 show():void{this.selected=0;this.root.visible=this.shade.visible=true;this.resize();this.render();this.root.focus();}
 hide():void{this.root.visible=this.shade.visible=false;this.close();}
 resize():void{const width=Math.max(34,Math.min(74,this.renderer.width-4));this.root.width=width;this.root.left=Math.max(1,Math.floor((this.renderer.width-width)/2));this.root.top=Math.max(2,Math.floor((this.renderer.height-19)/2));this.body.width=width-6;}
 private render():void{
  const s=this.service;
  this.body.content=`Installed: ${s.version}   ·   ${s.installation.kind}\nAutomatic updates: ${s.enabled?'ON':'OFF'} (on launch, then every 24h)\n\n${s.message}${s.phase==='downloading'?` ${s.percent}%`:''}\n\n${s.installation.kind==='source'?'Source checkout: use Git and rebuild. Local files stay intact.':s.installation.kind==='deb'||s.installation.kind==='rpm'?'Your package manager will request installation permission.':s.installation.kind==='windows'?'Install closes this WASH window before opening Windows Setup.':'Installation keeps your profiles and saved passwords.'}\nActive SSH sessions / file operations: ${this.sessions()} · Close them before installing.`;
  this.buttons[2]!.visible=s.phase==='ready'||s.canRestart;if(!this.buttons[this.selected]?.visible)this.selected=0;
  const labels=[['checking','downloading'].includes(s.phase)?' Cancel check / download [C] ':' Check now [C] ',` Automatic updates: ${s.enabled?'ON':'OFF'} [A] `,s.canRestart?' Restart WASH [I] ':' Install downloaded update [I] ',' Release notes / downloads [R] ',' Close [Esc] '];
  this.buttons.forEach((button,i)=>{button.content=labels[i]!;button.fg=i===this.selected?palette.ink:palette.text;button.bg=i===this.selected?palette.amber:palette.surface;});
 }
 handleKey(key:KeyEvent):void{key.preventDefault();key.stopPropagation();const name=key.name.toLowerCase();if(name==='escape'){this.hide();return;}if(this.busy)return;if(['tab','up','down'].includes(name)){do{this.selected=(this.selected+((key.shift||name==='up')?-1:1)+5)%5;}while(!this.buttons[this.selected]?.visible);this.render();}else if(name==='return')void this.run(this.selected);else{const i=['c','a','i','r'].indexOf(name);if(i>=0&&this.buttons[i]?.visible)void this.run(i);}}
 private async run(index:number):Promise<void>{if(this.busy)return;this.busy=index===2;try{
  if(index===0){if(['checking','downloading'].includes(this.service.phase))this.service.cancel();else await this.service.check();}
  else if(index===1)await this.service.toggle();
  else if(index===2){if(this.sessions()>0){await this.service.install(this.sessions());return;}if(this.service.canRestart){await this.service.restart();this.quit();}else{await this.service.install(0);if(this.service.quitAfterInstall)this.quit();}}
  else if(index===3)await openRelease(this.service.release?.page??'https://github.com/Aliazadi-1776/WASH/releases');else this.hide();
 }catch(error){this.notify(error instanceof Error?error.message:'Update action failed.');}finally{this.busy=false;this.render();}}
 dispose():void{this.service.off('change',this.changed);this.service.dispose();}
}
