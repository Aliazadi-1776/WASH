import { createHostClipboard, type HostClipboardService, type CliRenderer, type EmbeddedTerminalRenderable, type MouseEvent, type Selection, type Renderable } from "@opentui/core";
import {TerminalClipboard,type TerminalClipboardOutput} from "./terminal-clipboard.js";
import {desktopClipboard} from "./desktop-clipboard.js";

export interface ClipboardProblem {
  operation:"copy"|"paste";
  selection:"clipboard"|"primary";
  target:Renderable|null;
  status:"failed"|"unsupported"|"timed-out"|"denied";
  message:string;
  text?:string;
}

/** Desktop clipboard, PRIMARY selection and native bracketed-paste encoding. */
export class ClipboardController {
  private host: HostClipboardService;
  private lastSelection = "";
  private primaryWrite: Promise<void> = Promise.resolve();
  private disposed = false;
  private terminal:TerminalClipboard;

  constructor(private renderer: CliRenderer, private notify: (message: string) => void, host?: HostClipboardService,private access:(problem:ClipboardProblem|null)=>void=()=>{},output?:TerminalClipboardOutput) {
    this.host = host ?? (process.env.WASH_DESKTOP_CLIPBOARD ? desktopClipboard(process.env.WASH_DESKTOP_CLIPBOARD) : createHostClipboard({ maxReadBytes: 1024 * 1024, maxWriteBytes: 1024 * 1024, timeoutMs: 2000 }));
    renderer.on("selection", this.selectionChanged);
    this.terminal=new TerminalClipboard(renderer,output);
  }

  attach(terminal: Pick<EmbeddedTerminalRenderable, "onMouseDown" | "focus">, contextMenu: (event: MouseEvent) => void): void {
    terminal.onMouseDown = (event) => {
      if (event.propagationStopped && !event.modifiers.shift) return;
      if (event.button === 1) {
        event.preventDefault(); event.stopPropagation();
        terminal.focus();
        void this.paste("primary");
      } else if (event.button === 2) {
        event.preventDefault(); event.stopPropagation();
        contextMenu(event);
      }
    };
  }

  async copy(): Promise<void> {
    const editor=this.renderer.currentFocusedEditor;
    const text = editor?editor.getSelectedText():this.renderer.getSelection()?.getSelectedText() || this.lastSelection;
    await this.copyText(text);
  }

  async copyText(text:string):Promise<void>{
    if (!text) { this.notify("Select text, or use Commands → Copy visible terminal screen."); return; }
    if(Buffer.byteLength(text)>1024*1024){this.notify("Copy is limited to 1 MiB. Select less text.");return;}
    const problem:ClipboardProblem={operation:"copy",selection:"clipboard",target:this.renderer.currentFocusedRenderable,status:"failed",message:"Desktop copy is unavailable.",text};
    try {
      const result = await this.host.writeText(text);
      if (result.status === "written") this.notify("Copied to clipboard.");
      else if(result.status!=="cancelled"){
        if(this.renderer.copyToClipboardOSC52(text))this.notify("Copy request sent to your terminal; approve it if asked.");
        else this.problem(problem,result.status,result.status==="failed"?result.error:undefined);
      }
    } catch(error) { this.problem(problem,"failed",error); }
  }

  async paste(selection: "clipboard" | "primary" = "clipboard"): Promise<void> {
    return this.performPaste(selection,this.renderer.currentFocusedRenderable);
  }
  private async performPaste(selection:"clipboard"|"primary",target:Renderable|null):Promise<void>{
    if(!target||target.isDestroyed){this.notify("Focus a terminal or field before pasting.");return;}
    const problem:ClipboardProblem={operation:"paste",selection,target,status:"failed",message:"Desktop paste is unavailable."};
    try {
      if (selection === "primary") await this.primaryWrite;
      let result = await this.host.read({ selection, preferredTypes: ["text/plain"] });
      if (selection === "primary" && (result.status === "empty" || result.status === "unsupported")) {
        result = await this.host.read({ selection: "clipboard", preferredTypes: ["text/plain"] });
      }
      if (this.disposed) return;
      if (result.status === "read") {
        this.deliver(result.representation.bytes,target);
      } else if (result.status === "empty") this.notify("The clipboard has no text.");
      else if (result.status === "limit-exceeded") this.notify("Paste is limited to 1 MiB. Copy a smaller selection.");
      else if(result.status!=="cancelled")this.problem(problem,result.status,result.status==="failed"?result.error:undefined);
    } catch(error) { this.problem(problem,"failed",error); }
  }

  openAccess():void{this.access({operation:"paste",selection:"clipboard",target:this.renderer.currentFocusedRenderable,status:"unsupported",message:"Choose how to access your clipboard."});}
  cancelAccess():void{this.terminal.cancel();}
  async retry(problem:ClipboardProblem):Promise<void>{this.access(null);if(problem.operation==="copy")await this.copyText(problem.text??"");else await this.performPaste(problem.selection,problem.target);}
  async requestTerminal(problem:ClipboardProblem):Promise<void>{
    if(problem.operation==="copy"){
      if(this.terminal.copy(problem.text??"")){this.access(null);this.notify("Copy request sent to your terminal; approve it if asked.");}
      else this.access({...problem,message:"This terminal did not accept the copy request. Use its Copy menu."});
      return;
    }
    const result=await this.terminal.read(problem.selection);if(this.disposed||result.status==="cancelled")return;
    if(result.status==="read"){this.access(null);this.deliver(result.representation.bytes,problem.target);}
    else this.access({...problem,message:result.status==="timed-out"?"The terminal did not answer. Use its Paste shortcut or menu.":result.status==="empty"?"The terminal returned no text, or access was not granted.":result.status==="limit-exceeded"?"Terminal paste is limited to 1 MiB.":"This terminal cannot provide clipboard text. Use its Paste shortcut or menu."});
  }
  private deliver(bytes:Uint8Array,target:Renderable|null):void{
    if(!target||target.isDestroyed||this.renderer.currentFocusedRenderable!==target){this.notify("Paste cancelled because focus changed. Paste again in the intended pane.");return;}
    this.renderer.keyInput.processPaste(bytes);this.notify("Pasted.");
  }
  private problem(problem:ClipboardProblem,status:"failed"|"unsupported"|"timed-out",error?:unknown):void{
    if(this.disposed)return;
    const denied=error instanceof Error&&/permission|denied|not permitted|EACCES|EPERM/iu.test(error.message);
    this.access({...problem,status:denied?"denied":status,message:denied?"This desktop session denied clipboard access.":status==="unsupported"?"Text clipboard access is unavailable in this session.":status==="timed-out"?"The desktop clipboard did not answer in time.":"The desktop clipboard request failed. Retry or use your terminal."});
  }

  forgetSelection(clear = true): void { this.lastSelection = ""; if (clear) this.renderer.clearSelection(); }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.terminal.cancel();
    this.renderer.off("selection", this.selectionChanged);
    await this.primaryWrite;
    await this.host.dispose();
  }

  private selectionChanged = (selection: Selection | null): void => {
    if (!selection || selection.isDragging) return;
    const text = selection.getSelectedText();
    if (!text) return;
    this.lastSelection = text;
    // Terminal emulators may intercept Ctrl+Shift+C before WASH receives it.
    // Copy-on-selection makes native selection work in those hosts too.
    this.primaryWrite = Promise.all([
      this.host.writeText(text, { selection: "primary" }),
      this.host.writeText(text, { selection: "clipboard" }),
    ]).then((results) => {
      if (!this.disposed && results[1]?.status === "written") this.notify("Selection copied. Middle click or Paste to insert it.");
    }, () => {});
  };
}
