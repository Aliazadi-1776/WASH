import { BoxRenderable, TextRenderable, InputRenderable, InputRenderableEvents, type CliRenderer, type KeyEvent } from "@opentui/core";
import { createOptionsSchema, type CreateOptions } from "../ipc/messages.js";
import { context, palette } from "./controls.js";
export type Connection = Omit<CreateOptions, "cols" | "rows">;

export class ConnectionForm {
  readonly root: BoxRenderable;
  readonly inputs: InputRenderable[];
  private error: TextRenderable;
  private defaults: Omit<Connection, "target">;
  private base:Omit<Connection,"target">;
  private labels:TextRenderable[]=[];
  private heading:TextRenderable;
  private subtitle:TextRenderable;
  private hint:TextRenderable;
  constructor(private renderer: CliRenderer, defaults: Omit<Connection, "target">, private submit: (connection: Connection) => void, private cancel: () => void, private saveServer?: (connection:Connection)=>void,private chooseSaved?:()=>void) {
    this.defaults = defaults;
    this.base=defaults;
    const ctx = context(renderer);
    this.root = new BoxRenderable(ctx, { id: "connection-form", position: "absolute", zIndex: 50, width: 74, height: 20, border:true,borderColor:palette.rule,title:" WASH / SSH ",titleColor:palette.amber,backgroundColor: palette.surface });
    this.heading=new TextRenderable(ctx, { position: "absolute", left: 2, top: 1, height: 1, content: "Connect to a server", fg: palette.text, attributes: 1, selectable: false });this.root.add(this.heading);
    this.subtitle=new TextRenderable(ctx, { position: "absolute", left: 2, top: 2, height: 1, content: "Choose a saved server, or enter host details below.", fg: palette.muted, selectable: false });this.root.add(this.subtitle);
    this.root.add(new TextRenderable(ctx,{id:"connection-saved",position:"absolute",left:2,top:3,width:22,height:1,content:" Saved servers  [F4] ",fg:palette.amber,bg:palette.active,selectable:false,visible:!!chooseSaved,onMouseDown:e=>{if(e.button===0){e.stopPropagation();this.chooseSaved?.();}}}));
    const fields = [
      ["Host / SSH alias", "root@192.0.2.10 or an SSH alias", ""],
      ["Username", "Optional when included in host", defaults.user ?? ""],
      ["Port (optional)", "SSH config, otherwise 22", defaults.port === undefined ? "" : String(defaults.port)],
      ["SSH key path", "Optional · use SSH config / agent", defaults.identity ?? ""],
    ];
    this.inputs = fields.map(([label, placeholder, value], i) => {
      const top = 4 + i * 2;
      const caption=new TextRenderable(ctx, { position: "absolute", left: 2, top, width: 18, height: 1, content: label!, fg: palette.muted, selectable: false });this.labels.push(caption);this.root.add(caption);
      const input = new InputRenderable(ctx, { id: `connection-field-${i}`, position: "absolute", left: 22, top, width: 46, value: value!, placeholder: placeholder!, maxLength: i === 3 ? 4096 : 512, textColor: palette.text, backgroundColor: palette.ink, focusedBackgroundColor: palette.active });
      input.on("focused",()=>{caption.fg=palette.amber;});input.on("blurred",()=>{caption.fg=palette.muted;});
      input.on(InputRenderableEvents.ENTER, () => this.connect()); this.root.add(input); return input;
    });
    for(const input of this.inputs)input.placeholderColor=palette.muted;
    for (const [id,label, left, run] of [["connection-connect"," Connect ", 22, () => this.connect()], ["connection-cancel"," Cancel ", 34, cancel]] as const) {
      this.root.add(new TextRenderable(ctx, { id,position: "absolute", top: 12, left, height: 1, content: label, fg: label.includes("Connect") ? palette.ink : palette.text, bg: label.includes("Connect") ? palette.amber : palette.active, selectable: false, onMouseDown: (event) => { if (event.button === 0) { event.stopPropagation(); run(); } } }));
    }
    this.root.add(new TextRenderable(ctx,{id:"connection-save",position:"absolute",top:12,left:45,height:1,content:" Save server… ",fg:palette.muted,bg:palette.surface,selectable:false,onMouseDown:e=>{if(e.button===0){e.stopPropagation();this.connect(true);}}}));
    this.error = new TextRenderable(ctx, { id:"connection-error",position: "absolute", left: 2, top: 14, height: 1, fg: palette.error, wrapMode: "none" }); this.root.add(this.error);
    this.hint=new TextRenderable(ctx, { position: "absolute", left: 2, top: 16, height: 1, content: "Tab next field · Esc cancel · SSH asks for your password", fg: palette.muted, selectable: false });this.root.add(this.hint);
  }
  show(connection?: Connection): void {
    if (connection) {
      this.base=connection;
      this.inputs[0]!.value = connection.target; this.inputs[1]!.value = connection.user ?? "";
      this.inputs[2]!.value = connection.port === undefined ? "" : String(connection.port); this.inputs[3]!.value = connection.identity ?? "";
    }
    this.root.visible = true; this.error.content = ""; this.resize(); this.inputs[0]!.focus();
  }
  hide(): void { this.root.visible = false; }
  draft(): string[] { return this.inputs.map((input) => input.value); }
  restore(values?: string[]): void {
    this.base=this.defaults;
    const initial = values ?? ["", this.defaults.user ?? "", this.defaults.port === undefined ? "" : String(this.defaults.port), this.defaults.identity ?? ""];
    this.inputs.forEach((input, i) => { input.value = initial[i] ?? ""; });
  }
  resize(): void {
    const width = Math.max(34, Math.min(74, this.renderer.width - 4)),compact=this.renderer.height<24,narrow=width<60;
    const height=compact?15:20,inputLeft=narrow?17:22,fieldTop=compact?2:4;
    this.root.width=width;this.root.height=height;this.root.left=Math.max(1,Math.floor((this.renderer.width-width)/2));this.root.top=Math.max(2,Math.floor((this.renderer.height-height)/2));
    this.heading.top=compact?0:1;this.subtitle.visible=!compact;this.heading.width=width-6;this.subtitle.width=width-6;
    this.root.getChildren().find(child=>child.id==="connection-saved")!.top=compact?1:3;
    this.inputs.forEach((input,i)=>{input.top=fieldTop+i*2;input.left=inputLeft;input.width=Math.max(10,width-inputLeft-4);this.labels[i]!.top=input.top;this.labels[i]!.width=inputLeft-3;});
    for(const [id,left]of [["connection-connect",narrow?2:22],["connection-cancel",narrow?14:34],["connection-save",narrow?24:45]] as const){const button=this.root.getChildren().find(child=>child.id===id)!;button.left=left;button.top=compact?10:12;if(id==="connection-save")button.visible=width>=40;}
    this.error.width=width-6;this.error.top=compact?11:14;this.hint.top=compact?12:16;this.hint.width=width-6;
  }
  handleKey(key: KeyEvent): boolean {
    if (!this.root.visible) return false;
    if(key.name==="f4"&&this.chooseSaved)this.chooseSaved();
    else if (key.name === "tab") {
      const current = this.inputs.findIndex((input) => input.focused);
      this.inputs[(current + (key.shift ? -1 : 1) + this.inputs.length) % this.inputs.length]!.focus();
    } else if (key.name === "escape") this.cancel(); else return false;
    key.preventDefault(); key.stopPropagation(); return true;
  }
  connect(save=false): void {
    const target=this.inputs[0]!.value.trim();
    if(!target){this.error.content="Enter a host, or choose Saved servers (F4).";this.inputs[0]!.focus();return;}
    const port = this.inputs[2]!.value.trim();
    if (port && (!/^\d+$/u.test(port)||Number(port)<1||Number(port)>65535)) { this.error.content = "Port must be a number between 1 and 65535."; this.inputs[2]!.focus(); return; }
    const user = this.inputs[1]!.value.trim(), identity = this.inputs[3]!.value.trim();
    const options: Connection = { target, ...(port ? { port: Number(port) } : {}), ...(user ? { user } : {}), ...(identity ? { identity } : {}), ...(this.base.config ? { config: this.base.config } : {}),...(this.base.auth?{auth:this.base.auth}:{}) };
    const result = createOptionsSchema.safeParse({ ...options, cols: 80, rows: 24 });
    if (!result.success) { this.error.content = result.error.issues[0]?.message ?? "Check the connection settings."; return; }
    if(save)this.saveServer?.(options);else this.submit(options);
  }
}
