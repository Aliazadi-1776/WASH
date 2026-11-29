import type {ClipboardReadResult,ClipboardSelection} from "@opentui/core";

export interface TerminalClipboardOutput {write(bytes:Uint8Array):boolean;}
export interface OscSource {subscribeOsc(handler:(sequence:string)=>void):()=>void;}
const LIMIT=1024*1024;

/** Explicit user requests only; writes use the renderer's ordered NativeSession. */
export class TerminalClipboard {
  private cancelPending:(()=>void)|undefined;
  constructor(private source:OscSource,private output?:TerminalClipboardOutput,private timeoutMs=30_000){}
  cancel():void{this.cancelPending?.();}
  read(selection:ClipboardSelection):Promise<ClipboardReadResult>{
    this.cancel();if(!this.output)return Promise.resolve({status:"unsupported"});
    return new Promise(resolve=>{
      let settled=false;let unsubscribe=()=>{};let timer:NodeJS.Timeout|undefined;
      const finish=(result:ClipboardReadResult):void=>{if(settled)return;settled=true;clearTimeout(timer);unsubscribe();this.cancelPending=undefined;resolve(result);};
      this.cancelPending=()=>finish({status:"cancelled"});
      const target=selection==="primary"?"p":"c";
      unsubscribe=this.source.subscribeOsc(sequence=>{
        if(!sequence.startsWith(`\x1b]52;${target};`))return;
        if(sequence.length>Math.ceil(LIMIT/3)*4+20){finish({status:"limit-exceeded"});return;}
        const match=/^\x1b\]52;[cp];([A-Za-z0-9+/]*={0,2})(?:\x07|\x1b\\)$/u.exec(sequence);if(!match)return;
        const encoded=match[1]!;if(encoded.length%4!==0){finish({status:"failed",error:new Error("Invalid terminal clipboard reply.")});return;}
        const bytes=Buffer.from(encoded,"base64");
        if(bytes.length>LIMIT)finish({status:"limit-exceeded"});
        else if(!bytes.length)finish({status:"empty"});
        else finish({status:"read",representation:{mimeType:"text/plain",bytes}});
      });
      timer=setTimeout(()=>finish({status:"timed-out"}),this.timeoutMs);
      try{if(!this.output!.write(Buffer.from(`\x1b]52;${target};?\x07`)))finish({status:"failed",error:new Error("Terminal output is busy.")});}
      catch{finish({status:"failed",error:new Error("Cannot request terminal clipboard access.")});}
    });
  }
  copy(text:string):boolean{
    if(!this.output||Buffer.byteLength(text)>LIMIT)return false;
    try{return this.output.write(Buffer.from(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`));}catch{return false;}
  }
}
