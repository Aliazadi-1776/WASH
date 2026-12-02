import { BoxRenderable, TextRenderable, type CliRenderer, type KeyEvent, type HostClipboardService } from "@opentui/core";
import { EngineClient } from "./ipc/client.js";
import { ClipboardController } from "./ui/clipboard.js";
import { ConnectionForm, type Connection } from "./ui/connection-form.js";
import { Toolbar, ActionMenu, context, palette } from "./ui/controls.js";
import { TabStrip } from "./ui/tab-strip.js";
import { RenameDialog } from "./ui/rename-dialog.js";
import { SessionView } from "./workspace/session.js";
import {Workspace} from "./workspace/workspace.js";
import {WorkspaceCanvas} from "./workspace/canvas.js";
import {splitPane,removePane,grid,neighbor,resizeFocused,type Axis} from "./workspace/layout.js";
import {ServerLibrary,connectionOf} from "./ui/library.js";
import {snapshot,remapTree} from "./workspace/saved.js";
import type {SavedLayout} from "./ipc/settings.js";
import {StatusBar} from "./ui/status-bar.js";
import {CommandPicker,type QuickCommand} from "./ui/command-picker.js";
import {ClipboardAccessDialog} from "./ui/clipboard-access.js";
import type {TerminalClipboardOutput} from "./ui/terminal-clipboard.js";
import {UpdateDialog} from "./ui/updates.js";
import type {UpdateService} from "./update/service.js";
import {FilesWorkspace} from "./files/workspace.js";
export { palette } from "./ui/controls.js";

export class WashApp {
  readonly clipboard: ClipboardController;
  readonly files:FilesWorkspace;
  private root: BoxRenderable;
  private toolbar: Toolbar;
  private form: ConnectionForm;
  private menu: ActionMenu;
  private tabMenu: ActionMenu;
  private strip: TabStrip;
  private rename: RenameDialog;
  private help: BoxRenderable;
  private status: StatusBar;
  private commands:CommandPicker;
  private updates:UpdateDialog|undefined;
  private clipboardAccess:ClipboardAccessDialog;
  private rail: BoxRenderable;
  private views = new Map<number, Workspace>();
  private canvas:WorkspaceCanvas;
  private layoutMenu:ActionMenu;
  readonly library:ServerLibrary;
  private nextSplit=1;
  private activeId = 0;
  private nextId = 1;
  private menuTabId = 0;
  private renamingId = 0;
  private leader = false;
  private leaderTimer: NodeJS.Timeout | undefined;
  private messageTimer: NodeJS.Timeout | undefined;
  private quitting = false;
  private engineFault = (error: Error) => { for (const group of this.views.values()) for(const pane of group.panes.values()) pane.bridge.engineFailed(error.message); };
  get terminal() { return this.active.terminal; }
  get bridge() { return this.active.bridge; }
  get tabCount(): number { return this.views.size; }
  get activeTabId(): number { return this.activeId; }
  private get activeGroup():Workspace {const group=this.views.get(this.activeId);if(!group)throw new Error("No active workspace tab.");return group;}
  private get active():SessionView {return this.activeGroup.active;}
  get paneCount():number{return this.activeGroup.panes.size;}
  get paneIds():number[]{return [...this.activeGroup.panes.keys()];}
  get activePaneId():number{return this.active.id;}

  constructor(readonly renderer: CliRenderer, private client: EngineClient, private quit: () => void, connectionDefaults: Omit<Connection, "target"> = {}, clipboardHost?: HostClipboardService,clipboardOutput?:TerminalClipboardOutput,updateService?:UpdateService) {
    const ctx = context(renderer);
    this.root = new BoxRenderable(ctx, { id: "wash", width: "100%", height: "100%", backgroundColor: palette.ink, onMouseDown: (event) => { if (event.button === 0) { this.menu.hide(); this.tabMenu.hide(); this.layoutMenu.hide(); } } }); renderer.root.add(this.root);
    this.toolbar = new Toolbar(renderer, [
      { label: "Connect", run: () => this.showConnection() }, {label:"Files",run:()=>this.openFiles()}, { label: "New tab", run: () => { void this.newTab(); } },
      { label: "Copy", run: () => { void this.clipboard.copy(); } }, { label: "Paste", run: () => { void this.clipboard.paste(); } },
      { label: "Split", run: () => this.showLayoutMenu() }, { label: "Servers", run: () => this.library.toggle() }, { label: "Reconnect", run: () => this.reconnect() }, { label: "Help", run: () => this.showHelp() }, { label: "Quit", run: quit },
      {label:"Commands",run:()=>this.showCommands()},
      ...(updateService?[{label:"Updates",run:()=>this.updates?.show()}]:[]),
    ]);
    this.status = new StatusBar(renderer);
    this.rail = new BoxRenderable(ctx, { id: "focus", position: "absolute", left: 0, top: 2, width: 1, border: ["left"], borderColor: palette.amber, shouldFill: false });
    this.clipboard = new ClipboardController(renderer, (message) => this.notify(message), clipboardHost,problem=>{if(problem)this.clipboardAccess.show(problem);else this.clipboardAccess.hide();},clipboardOutput);
    this.clipboardAccess=new ClipboardAccessDialog(renderer,problem=>this.clipboard.retry(problem),problem=>this.clipboard.requestTerminal(problem),()=>this.clipboard.cancelAccess(),message=>this.notify(message));
    this.root.add(this.clipboardAccess.shade);this.root.add(this.clipboardAccess.root);
    this.form = new ConnectionForm(renderer, connectionDefaults, (connection) => { void this.connect(connection); }, () => this.cancelConnection(),connection=>this.library.add(connection),()=>this.chooseSavedForPane());
    this.strip = new TabStrip(renderer, (id) => this.selectTab(id), (id) => { void this.closeTab(id); }, () => { void this.newTab(); }, (id, x, y) => { this.menuTabId = id; this.tabMenu.show(x, y, renderer.width, renderer.height); });
    this.rename = new RenameDialog(renderer, (name) => { const view = this.views.get(this.renamingId); if (view) { view.name = name; view.customName = true; } this.renderTabs(); this.focusActive(); }, () => { this.rename.hide(); this.focusActive(); });
    this.menu = new ActionMenu(renderer, [
      { label: "Copy selection    Ctrl+Space C", run: () => { void this.clipboard.copy(); } }, { label: "Paste             Ctrl+Space V", run: () => { void this.clipboard.paste(); } },
      { label: "New SSH tab", run: () => { void this.newTab(); } }, { label: "Reconnect", run: () => this.reconnect() },
      { label: "Change this pane server", run: () => this.editConnection() },
      { label: "Split / grid layout", run: () => this.showLayoutMenu() },
      { label: "Close pane", run: () => {void this.closePane(this.active.id);} },
      { label: "Rename tab", run: () => this.renameTab(this.activeId) }, { label: "Close tab", run: () => { void this.closeTab(this.activeId); } }, { label: "Help", run: () => this.showHelp() },
    ]);
    this.tabMenu = new ActionMenu(renderer, [
      { label: "Switch to tab", run: () => this.selectTab(this.menuTabId) }, { label: "Rename tab", run: () => this.renameTab(this.menuTabId) },
      { label: "Reconnect", run: () => { this.selectTab(this.menuTabId); this.reconnect(); } }, { label: "Close tab", run: () => { void this.closeTab(this.menuTabId); } },
    ], "tab-menu");
    this.layoutMenu=new ActionMenu(renderer,[
      {label:"Split right",run:()=>{void this.split("vertical");}},
      {label:"Split down",run:()=>{void this.split("horizontal");}},
      {label:"2 × 2 grid",run:()=>{void this.gridLayout();}},
      {label:"Close focused pane",run:()=>{void this.closePane(this.active.id);}},
      {label:"Connect another server on right",run:()=>{void this.split("vertical",null);}},
      {label:"Zoom / restore focused pane",run:()=>this.toggleZoom()},
    ],"layout-menu");
    this.canvas=new WorkspaceCanvas(renderer,this.root,(id,preserve)=>this.focusPane(id,preserve),(id)=>{void this.closePane(id);},()=>this.resize(),id=>this.toggleZoom(id));
    this.library=new ServerLibrary(renderer,client,{
      connect:async(connection,newTab)=>{if(newTab&&this.active.connection)await this.newTab(connection);else await this.connect(connection);},
      snapshot:name=>snapshot(this.activeGroup,name),restore:layout=>this.restoreLayout(layout),changed:()=>this.resize(),focus:()=>this.focusActive(),notify:message=>this.notify(message),
      focusSaved:()=>{if(!this.active.connection){this.form.hide();this.library.showServers();this.resize();}else this.focusActive();},
    });
    this.root.add(this.library.root);for(const overlay of this.library.overlays)this.root.add(overlay);
    this.commands=new CommandPicker(renderer,()=>this.focusActive(),message=>this.notify(message));this.root.add(this.commands.shade);this.root.add(this.commands.root);this.clipboard.attach(this.commands.search,()=>{});
    this.files=new FilesWorkspace(renderer,client,()=>this.chooseSavedForFiles(),()=>this.focusActive(),message=>this.notify(message));this.root.add(this.files.root);for(const overlay of this.files.overlays)this.root.add(overlay);
    for(const input of this.files.inputs)this.clipboard.attach(input,()=>{});
    for(const input of this.library.inputs)this.clipboard.attach(input,(event)=>this.menu.show(event.x,event.y,renderer.width,renderer.height));
    for (const input of this.form.inputs) this.clipboard.attach(input, (event) => this.menu.show(event.x, event.y, renderer.width, renderer.height));
    this.help = new BoxRenderable(ctx, { id: "help", position: "absolute", zIndex: 90, width: 76, height: 22, backgroundColor: palette.surface, border: true, borderColor: palette.rule, visible: false, focusable: true });
    this.help.add(new TextRenderable(ctx, { position: "absolute", top: 0, left: 1, width: 72, height: 19, fg: palette.text, content: "WASH · Keyboard\n\nPrefix: Ctrl+Space or F12 (Windows/Linux). Release, then the key.\nPrefix then P: search every command.\nCtrl+Space, then T: new tab; 1..9: switch tab.\nCtrl+Space, then C / V: copy selection / paste.\nCtrl+Space, then D: connect another server beside this one.\nCtrl+Space, then arrows: resize; Z: zoom / restore pane.\nCtrl+Space, then M: menu; arrows / Enter choose.\nCtrl+Shift+Right / Down: split. Ctrl+Shift+G: grid.\nAlt+Arrow: focus pane. Ctrl+Space, then X / W: close pane / tab.\nCtrl+Space, then S: show/hide servers; Esc or × also closes.\nConnection form: F4 saved servers. Profile: F5 save/connect.\nBlocked clipboard: Retry or Ask terminal; approve if prompted.\nMiddle click: paste. Linux app: Ctrl+Shift+C / V copy / paste.\nPrefix then F: SFTP files; U: updates; H / Q: help / quit.\nFiles: Tab sides · F5 copy · F6 rename · F7 mkdir · F8 delete.\nF4 saved server · F9 queue · F10 return to SSH.\nCtrl+C/D/Z/W keep their shell meanings.", selectable: false }));
    this.help.add(new TextRenderable(ctx, { position: "absolute", top: 19, left: 1, height: 1, content: " Close · Escape ", fg: palette.ink, bg: palette.amber, selectable: false, onMouseDown: (event) => { if (event.button === 0) { event.stopPropagation(); this.closeHelp(); } } }));
    for (const child of [this.toolbar.root, this.strip.root, this.status, this.rail, this.form.root, this.help, this.menu.root, this.tabMenu.root, this.rename.root,this.layoutMenu.root,this.toolbar.overflow.root]) this.root.add(child);
    if(updateService){this.updates=new UpdateDialog(renderer,updateService,()=>this.allPanes().filter(p=>["starting","ssh_running","closing"].includes(p.bridge.status.state)).length+this.files.model.activeCount,()=>this.focusActive(),quit,message=>this.notify(message));this.root.add(this.updates.shade);this.root.add(this.updates.root);}
    const initial = this.createWorkspace(); this.activeId = initial.id;
    renderer.keyInput.on("keypress", this.keypress); renderer.on("resize", this.resize); client.on("fault", this.engineFault);
    this.resize(); this.form.show(); this.refreshStatus();
  }

  async initialize():Promise<void>{await this.library.initialize();if(!this.active.connection&&(this.library.profiles.length||this.library.layouts.length)){this.form.hide();if(this.library.profiles.length)this.library.showServers();else this.library.showLayouts();this.resize();this.notify("Open a saved server, or choose Connect for another server.");}}
  async restoreLayout(layout:SavedLayout):Promise<void>{
    if(this.allPanes().length+layout.panes.length>16){this.notify("Close panes before opening this layout (limit 16).");return;}
    const group=this.createWorkspace(),first=group.active,ids=new Map<number,number>();
    for(const [i,saved]of layout.panes.entries()){const pane=i===0?first:this.createPane();group.panes.set(pane.id,pane);pane.connection=connectionOf(saved.connection);ids.set(saved.id,pane.id);}
    group.layout=remapTree(layout.tree,ids);group.focused=ids.get(layout.focused)!;group.name=layout.name;group.customName=true;this.selectTab(group.id);
    await Promise.all([...group.panes.values()].map(pane=>pane.connect(pane.connection!)));this.focusActive();
  }

  async connect(connection: Connection): Promise<void> {
    const view = this.active;
    if (this.quitting || view.closing || view.bridge.status.state === "starting" || view.bridge.status.state === "closing") return;
    if(this.files.visible)this.files.hide();
    view.connection=connection;
    this.form.hide(); this.help.visible = false; this.menu.hide(); this.tabMenu.hide(); this.rename.hide();
    view.terminal.visible = true; this.clipboard.forgetSelection(); this.resize(); view.terminal.focus(); if(!this.activeGroup.customName&&view.id===this.activeGroup.panes.keys().next().value)this.activeGroup.name=connection.target; await view.connect(connection); this.renderTabs();
  }
  async newTab(connection?:Connection):Promise<number>{
    if(this.allPanes().length>=16){this.notify("Close a pane before opening another (limit 16).");return this.activeId;}
    const group=this.createWorkspace();this.selectTab(group.id);if(connection)await this.connect(connection);return group.id;
  }
  selectTab(id:number):void{
    if(this.files.visible)this.files.hide();
    const next=this.views.get(id);if(!next||next.closing)return;
    const old=this.views.get(this.activeId)?.active;if(old&&this.form.root.visible)old.draft=this.form.draft();old?.terminal.blur();
    this.activeId=id;this.clipboard.forgetSelection();this.menu.hide();this.tabMenu.hide();this.layoutMenu.hide();this.help.visible=false;this.rename.hide();
    if(next.active.connection)this.form.hide();else{this.form.restore(next.active.draft);this.form.show();}
    this.resize();if(next.active.connection)next.active.terminal.focus();this.refreshStatus();
  }
  focusPane(id:number,preserveSelection=false):void{
    const group=this.groupFor(id);if(!group)return;
    if(group.id!==this.activeId){group.focused=id;this.selectTab(group.id);return;}
    if(group.focused!==id){if(this.form.root.visible)group.active.draft=this.form.draft();group.active.terminal.blur();group.focused=id;this.clipboard.forgetSelection(!preserveSelection);}
    if(group.active.connection)this.form.hide();else{this.form.restore(group.active.draft);this.form.show();}
    this.resize();if(group.active.connection&&!group.active.terminal.focused)group.active.terminal.focus();this.refreshStatus();
  }
  renameTab(id:number):void{const group=this.views.get(id);if(group){this.renamingId=id;this.rename.show(group.name);}}
  async split(axis:Axis,connection:Connection|null|undefined=this.active.connection):Promise<number|undefined>{
    const group=this.activeGroup;if(group.panes.size>=4||this.allPanes().length>=16){this.notify("Limit: 4 panes per tab and 16 panes overall.");return;}
    group.zoomed=false;
    const pane=this.createPane();group.panes.set(pane.id,pane);group.layout=splitPane(group.layout,group.focused,pane.id,axis,`split-${this.nextSplit++}`);
    this.focusPane(pane.id);if(connection)await this.connect(connection);return pane.id;
  }
  async gridLayout():Promise<void>{
    const group=this.activeGroup,connection=this.active.connection,missing=4-group.panes.size;
    if(this.allPanes().length+missing>16){this.notify("Close a pane before opening the grid (limit 16).");return;}
    group.zoomed=false;const created:SessionView[]=[];while(group.panes.size<4){const pane=this.createPane();group.panes.set(pane.id,pane);created.push(pane);}
    group.layout=grid([...group.panes.keys()],`grid-${this.nextSplit++}`);this.resize();
    if(connection)await Promise.all(created.map(pane=>pane.connect(connection)));this.focusActive();
  }
  async closePane(id:number):Promise<void>{
    const group=this.groupFor(id),pane=group?.panes.get(id);if(!group||!pane||pane.closing)return;
    if(group.panes.size===1){await this.closeTab(group.id);return;}
    group.zoomed=false;
    pane.closing=true;try{await pane.bridge.dispose();}finally{
      this.canvas.remove(pane);group.panes.delete(id);group.layout=removePane(group.layout,id)!;
      if(group.focused===id)group.focused=group.panes.keys().next().value!;
      if(group.id===this.activeId)this.focusPane(group.focused);else this.resize();
    }
  }
  async closeTab(id:number):Promise<void>{
    const group=this.views.get(id);if(!group||group.closing)return;group.closing=true;
    try{await Promise.all([...group.panes.values()].map(pane=>pane.bridge.dispose()));}finally{
      for(const pane of group.panes.values())this.canvas.remove(pane);this.views.delete(id);
      if(!this.quitting){if(!this.views.size)this.createWorkspace();if(this.activeId===id)this.selectTab(this.views.keys().next().value!);else this.resize();}
    }
  }
  async dispose():Promise<void>{
    if(this.quitting)return;this.quitting=true;clearTimeout(this.leaderTimer);clearTimeout(this.messageTimer);
    this.renderer.keyInput.off("keypress",this.keypress);this.renderer.off("resize",this.resize);this.client.off("fault",this.engineFault);
    this.updates?.dispose();this.files.dispose();
    await this.clipboard.dispose();await Promise.all(this.allPanes().map(pane=>pane.bridge.dispose()));
  }
  private createPane():SessionView{
    const pane=new SessionView(this.nextId++,this.renderer,this.client,(changed)=>{if(this.quitting)return;if(changed.id===this.activeGroup.focused)this.refreshStatus();this.resize();});
    this.canvas.mount(pane);this.clipboard.attach(pane.terminal,(event)=>this.menu.show(event.x,event.y,this.renderer.width,this.renderer.height));return pane;
  }
  private createWorkspace():Workspace{const pane=this.createPane(),group=new Workspace(pane.id,pane);this.views.set(group.id,group);return group;}
  private groupFor(id:number):Workspace|undefined{return [...this.views.values()].find(group=>group.panes.has(id));}
  private allPanes():SessionView[]{return [...this.views.values()].flatMap(group=>[...group.panes.values()]);}
  private renderTabs():void{this.strip.update([...this.views.values()].map(group=>({id:group.id,label:group.name+(group.panes.size>1?` ·${group.panes.size}`:""),failed:[...group.panes.values()].some(pane=>pane.bridge.status.state==="failed"||pane.bridge.status.state==="exited")})),this.activeId,this.renderer.width);}
  private showConnection(): void { if(this.files.visible)this.files.hide(); if (this.active.connection) void this.newTab(); else { this.form.show(); this.terminal.visible = false; } }
  private cancelConnection(): void { if (this.active.connection) this.focusActive(); else if(this.activeGroup.panes.size>1)void this.closePane(this.active.id);else if (this.views.size > 1) void this.closeTab(this.activeId); else this.quit(); }
  private focusActive(): void { if(this.files.visible){this.files.focus();return;} if (this.active.connection) { this.form.hide(); this.resize(); if(this.terminal.visible)this.terminal.focus(); } else if(!this.form.root.visible&&this.library.width)this.library.focusList();else this.form.show(); }
  private editConnection():void{this.terminal.visible=false;this.form.show(this.active.connection);}
  private showLayoutMenu():void{const button=this.toolbar.root.getChildren().find(child=>child.id==="action-split");this.layoutMenu.show(button?.x??7,2,this.renderer.width,this.renderer.height);}
  private reconnect(): void { if (this.active.connection) void this.connect(this.active.connection); else this.showConnection(); }
  private showHelp(): void { this.menu.hide(); this.tabMenu.hide(); this.help.visible = true; this.help.focus(); }
  private closeHelp(): void { this.help.visible = false; if(this.form.root.visible)this.form.show();else this.focusActive(); }
  private refreshStatus(): void {
    const view = this.views.get(this.activeId)?.active; if (!view) return;
    this.status.show(view.bridge.status,view.connection?.target,this.views.size,this.allPanes().length);
  }
  openFiles():void{if(this.files.visible){this.files.hide();return;}if(this.form.root.visible)this.active.draft=this.form.draft();this.form.hide();this.menu.hide();this.tabMenu.hide();this.layoutMenu.hide();this.help.visible=false;this.files.show(this.active.connection);}
  private chooseSavedForFiles():void{
    const profiles=this.library.profiles;
    this.commands.show([...(this.active.connection?[{id:'file-current-server',label:'Current SSH server',hint:this.active.connection.target,run:()=>this.files.model.connect(this.active.connection!)}]:[]),...profiles.map(profile=>({id:`file-server-${profile.id}`,label:profile.name,hint:profile.target,keywords:`${profile.target} ${profile.group}`,run:()=>this.files.model.connect(connectionOf(profile))})),{id:'file-new-connection',label:'Connect to another server…',run:()=>this.showConnection()}],{title:'SFTP · saved servers',placeholder:'Search server name or host…',emptyText:'No matching servers.',footer:'↑↓ choose · Enter open SFTP · Esc back to files',dismiss:()=>this.focusActive()});
  }
  private chooseSavedForPane():void{
    const pane=this.active,focused=this.form.inputs.find(input=>input.focused);
    this.menu.hide();this.tabMenu.hide();this.layoutMenu.hide();this.toolbar.overflow.hide();this.library.hideMenus();
    const profiles=this.library.profiles;
    this.commands.show(profiles.map(profile=>({id:`saved-${profile.id}`,label:`${profile.favorite?"★ ":""}${profile.name}`,hint:profile.target,keywords:`${profile.target} ${profile.group}`,run:async()=>{
      const group=this.groupFor(pane.id);if(!group||group.closing||pane.closing){this.notify("That pane is closed. Choose a saved server again.");return;}
      this.focusPane(pane.id);await this.connect(connectionOf(profile));
    }})),{title:"Saved servers · this pane",placeholder:"Search server name, host or group…",emptyText:profiles.length?"No saved servers match your search.":"No saved servers yet. Use Servers → Add to save one.",footer:"↑↓ choose · Enter connect here · Esc back to form",dismiss:()=>{if(this.active.id===pane.id&&!pane.closing){this.form.show();if(focused&&!focused.isDestroyed)focused.focus();}else this.focusActive();}});
  }
  private showCommands():void{
    if(this.library.modal)return;
    this.menu.hide();this.tabMenu.hide();this.layoutMenu.hide();this.toolbar.overflow.hide();this.library.hideMenus();this.help.visible=false;this.rename.hide();
    const actions:QuickCommand[]=[
      {id:"files",label:"Open SFTP file manager",hint:"F12 F",keywords:"upload download transfer queue files",run:()=>this.openFiles()},
      {id:"connect",label:"Connect to a server",run:()=>this.showConnection()},
      {id:"new-tab",label:"New SSH tab",hint:"Ctrl+Space T",run:()=>this.newTab()},
      {id:"split-right",label:"Split right",hint:"Ctrl+Shift+Right",run:()=>this.split("vertical")},
      {id:"split-down",label:"Split down",hint:"Ctrl+Shift+Down",run:()=>this.split("horizontal")},
      {id:"server-right",label:"Connect another server on right",hint:"Ctrl+Space D",run:()=>this.split("vertical",null)},
      {id:"zoom",label:"Zoom / restore focused pane",hint:"Ctrl+Space Z",run:()=>this.toggleZoom()},
      {id:"grid",label:"2 × 2 grid",keywords:"four panes layout",run:()=>this.gridLayout()},
      {id:"servers",label:"Show saved servers",hint:"Ctrl+Space S",run:()=>this.library.showServers()},
      {id:"save-server",label:"Save this server",run:()=>{if(this.active.connection)this.library.add(this.active.connection);else this.form.connect(true);}},
      {id:"add-server",label:"Add saved server",run:()=>this.library.add()},
      {id:"layouts",label:"Show saved layouts",run:()=>this.library.showLayouts()},
      {id:"save-layout",label:"Save current layout",run:()=>this.library.saveWorkspace()},
      {id:"import-ssh",label:"Import SSH config",run:()=>this.library.importDefault()},
      {id:"import-file",label:"Import another SSH config file",run:()=>this.library.chooseImport()},
      {id:"edit-server",label:"Edit selected saved item",keywords:"rename server layout",run:()=>this.library.editSelected()},
      {id:"duplicate-server",label:"Duplicate selected server",run:()=>this.library.duplicateSelected()},
      {id:"favorite-server",label:"Toggle selected server favorite",run:()=>this.library.favoriteSelected()},
      {id:"delete-server",label:"Delete selected saved item",run:()=>this.library.deleteSelected()},
      {id:"change-server",label:"Change server in focused pane",run:()=>this.editConnection()},
      {id:"copy",label:"Copy selection",hint:"Ctrl+Space C",run:()=>this.clipboard.copy()},
      {id:"copy-screen",label:"Copy visible terminal screen",keywords:"keyboard output clipboard",run:()=>this.clipboard.copyText(this.active.terminal.screen().lines.map(line=>line.trimEnd()).join("\n").trimEnd())},
      {id:"paste",label:"Paste clipboard",hint:"Ctrl+Space V",run:()=>this.clipboard.paste()},
      {id:"clipboard-access",label:"Clipboard access options",keywords:"permission allow paste copy",run:()=>this.clipboard.openAccess()},
      {id:"wider",label:"Resize pane wider",run:()=>this.resizePane("vertical",.05)},
      {id:"narrower",label:"Resize pane narrower",run:()=>this.resizePane("vertical",-.05)},
      {id:"taller",label:"Resize pane taller",run:()=>this.resizePane("horizontal",.05)},
      {id:"shorter",label:"Resize pane shorter",run:()=>this.resizePane("horizontal",-.05)},
      {id:"reconnect",label:"Reconnect focused pane",hint:"Ctrl+Space R",run:()=>this.reconnect()},
      {id:"rename",label:"Rename current tab",run:()=>this.renameTab(this.activeId)},
      {id:"close-pane",label:"Close focused pane",hint:"Ctrl+Space X",run:()=>this.closePane(this.active.id)},
      {id:"close-tab",label:"Close current tab",hint:"Ctrl+Space W",run:()=>this.closeTab(this.activeId)},
      {id:"help",label:"Quick help",hint:"Ctrl+Space H",run:()=>this.showHelp()},
      {id:"quit",label:"Quit WASH",hint:"Ctrl+Space Q",run:()=>this.quit()},
    ];
    if(this.updates)actions.push({id:"updates",label:"Check for updates / automatic updates",hint:"F12 U",run:()=>this.updates!.show()});
    for(const group of this.views.values())actions.push({id:`tab-${group.id}`,label:`Switch tab · ${[...this.views.keys()].indexOf(group.id)+1} / ${group.name}`,keywords:"workspace",run:()=>this.selectTab(group.id)});
    for(const profile of this.library.profiles)actions.push({id:`server-${profile.id}`,label:`Connect · ${profile.name}`,keywords:`${profile.target} ${profile.group}`,run:async()=>{if(this.active.connection)await this.newTab(connectionOf(profile));else await this.connect(connectionOf(profile));}});
    for(const layout of this.library.layouts)actions.push({id:`layout-${layout.id}`,label:`Open layout · ${layout.name}`,run:()=>this.restoreLayout(layout)});
    this.commands.show(actions);
  }
  private resizePane(axis:Axis,amount:number):void{if(resizeFocused(this.activeGroup.layout,this.active.id,axis,amount)){this.resize();this.notify("Pane resized.");}else this.notify("No matching split can be resized further.");}
  private toggleZoom(id=this.active.id):void{const group=this.groupFor(id);if(!group||group.panes.size<2){this.notify("This pane already fills the workspace.");return;}this.focusPane(id);group.zoomed=!group.zoomed;this.resize();this.focusActive();this.notify(group.zoomed?"Pane zoomed. Double-click its header or Ctrl+Space then Z to restore.":"Split layout restored.");}
  private notify(message: string): void { this.status.content = ` ${message}`; clearTimeout(this.messageTimer); this.messageTimer = setTimeout(() => this.refreshStatus(), 5000); }
  private resize = (): void => {
    this.toolbar.resize(this.renderer.width); this.status.layout(this.renderer.width); this.status.top = Math.max(0, this.renderer.height - 1);this.commands.resize();this.updates?.resize();this.files.resize();
    this.clipboardAccess.resize();
    this.status.setCounts(this.views.size,this.allPanes().length);
    const rows = Math.max(1, Math.min(250, this.renderer.height - 3));
    this.library.resize();this.rail.left=this.library.width;this.rail.height = rows;this.rail.visible=this.activeGroup.panes.size===1&&!!this.active.connection&&!this.form.root.visible;this.canvas.render(this.views.values(),this.activeGroup,this.form.root.visible,this.library.width);
    this.form.resize(); this.help.left = Math.max(0, Math.floor((this.renderer.width - 76) / 2)); this.help.top = Math.max(1, Math.floor((this.renderer.height - 22) / 2)); this.renderTabs();
    if (this.renderer.width < 40 || this.renderer.height < 18) this.status.content = "Enlarge the terminal to at least 40×18.";
  };
  private keypress = (key: KeyEvent): void => {
    if (key.eventType === "release") return; const consume = (): void => { key.preventDefault(); key.stopPropagation(); };
    const name = key.name.toLowerCase();

    if ((key.ctrl && key.shift && name === "c") || (key.ctrl && name === "insert")) { consume(); void this.clipboard.copy(); return; }
    if ((key.ctrl && key.shift && name === "v") || (key.shift && name === "insert")) { consume(); void this.clipboard.paste(); return; }
    if(this.files.authentication.root.visible){this.files.authentication.handleKey(key);return;}
    if(this.files.dialog.root.visible){this.files.dialog.handleKey(key);return;}
    if(this.updates?.root.visible){this.updates.handleKey(key);return;}
    if(this.clipboardAccess.root.visible){this.clipboardAccess.handleKey(key);return;}
    if(this.commands.root.visible){this.commands.handleKey(key);return;}
    for(const menu of [this.menu,this.tabMenu,this.layoutMenu,this.toolbar.overflow])if(menu.handleKey(key))return;
    const prefix=(key.ctrl&&name==='space')||key.sequence==='\x00'||(name==='f12'&&!key.ctrl&&!key.meta&&!key.shift);
    if(this.files.visible&&!this.leader&&!prefix&&!this.help.visible){this.files.handleKey(key);return;}
    if(this.library.handleKey(key)||this.library.modal)return;
    if(key.meta&&["left","right","up","down"].includes(name)){consume();const id=neighbor(this.canvas.positions,this.active.id,name as "left"|"right"|"up"|"down");if(id!==undefined)this.focusPane(id);return;}
    if (key.meta && /^[1-9]$/u.test(name)) { consume(); const view = [...this.views.values()][Number(name) - 1]; if (view) this.selectTab(view.id); return; }
    if (key.ctrl && key.shift) {
      if(name==="p"){consume();this.showCommands();return;}
      if(name==="s"){consume();this.library.toggle();return;}
      if(name==="right"||name==="down"){consume();void this.split(name==="right"?"vertical":"horizontal");return;}
      if(name==="g"){consume();void this.gridLayout();return;}
      if(name==="x"){consume();void this.closePane(this.active.id);return;}
      if (name === "q") { consume(); this.quit(); return; }
      if (name === "t" || name === "n") { consume(); void this.newTab(); return; }
      if (name === "w") { consume(); void this.closeTab(this.activeId); return; }
      if (name === "r") { consume(); this.reconnect(); return; }
      if (name === "h") { consume(); this.showHelp(); return; }
    }
    if(key.shift&&name==="f10"){consume();this.menu.show(this.active.terminal.x+2,this.active.terminal.y+1,this.renderer.width,this.renderer.height);return;}
    if (this.rename.root.visible) { if (name === "escape") { consume(); this.rename.hide(); this.focusActive(); } return; }
    if (this.help.visible) { consume(); if (name === "escape" || name === "return") this.closeHelp(); return; }
    if ((this.menu.root.visible || this.tabMenu.root.visible||this.layoutMenu.root.visible||this.toolbar.overflow.root.visible) && name === "escape") { consume(); this.menu.hide(); this.tabMenu.hide();this.layoutMenu.hide();this.toolbar.overflow.hide(); return; }
    if ((key.ctrl && name === "space") || key.sequence === "\x00" || (name === "f12" && !key.ctrl && !key.meta && !key.shift)) {
      consume(); if (this.leader) { this.leader = false; if (this.bridge.session !== undefined) this.client.input(this.bridge.session, name === "f12" ? this.terminal.encodeKey(key) : Uint8Array.of(0)); } else this.leader = true;
      clearTimeout(this.leaderTimer); if (this.leader) this.leaderTimer = setTimeout(() => { this.leader = false; this.refreshStatus(); }, 3000);
      this.status.content = this.leader ? " F Files · T Tab · D Server beside · P Commands · V Paste · C Copy · U Updates · H Help · Esc Cancel" : " Copy/Paste and Help are in the toolbar"; return;
    }
    if (!this.leader) { this.form.handleKey(key); return; } this.leader = false; clearTimeout(this.leaderTimer); consume();
    if(["left","right","up","down"].includes(name))this.resizePane(name==="left"||name==="right"?"vertical":"horizontal",name==="left"||name==="up"?-.05:.05);
    else if(name==="p")this.showCommands();else if(name==="h")this.showHelp();else if(name==="s")this.library.toggle();else if(name==="c")void this.clipboard.copy();else if(name==="v")void this.clipboard.paste();
    else if(name==="m")this.menu.show(this.active.terminal.x+2,this.active.terminal.y+1,this.renderer.width,this.renderer.height);
    else if(/^[1-9]$/u.test(name)){const tab=[...this.views.values()][Number(name)-1];if(tab)this.selectTab(tab.id);}
    else if(name==="f")this.openFiles();
    else if(name==="u")this.updates?.show();
    else if (name === "q") this.quit(); else if (name === "r") this.reconnect(); else if (name === "t" || name === "n") void this.newTab();
    else if(name==="w")void this.closeTab(this.activeId);else if(name==="x")void this.closePane(this.active.id);else if(name==="g")void this.gridLayout();
    else if(name==="d")void this.split("vertical",null);
    else if(name==="z")this.toggleZoom();
    else if (name === "escape") this.focusActive(); this.refreshStatus();
  };
}
