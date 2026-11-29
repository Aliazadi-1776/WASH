import {InputRenderable,InputRenderableEvents,type InputRenderableOptions,type PasteEvent,type RenderContext} from "@opentui/core";

/** The native editor/selection/undo buffer contains bullets only, never the password. */
export class SecretInput extends InputRenderable {
  #parts:string[]=[];
  constructor(ctx:RenderContext,options:InputRenderableOptions,private changed:()=>void,private invalid:()=>void){super(ctx,{...options,value:"",maxLength:1023});}
  get hasSecret():boolean{return this.#parts.length>0;}
  secret():string{return this.#parts.join("");}
  clearSecret():void{this.#parts.fill("");this.#parts=[];super.value="";}
  override getSelectedText():string{return "";}
  override insertChar(char:string):void{this.insertText(char);}
  override insertText(text:string):void{
    if(/[\x00-\x1f\x7f-\x9f]/u.test(text)){this.invalid();return;}
    const selection=this.getSelection(),start=selection?.start??this.cursorOffset,end=selection?.end??start;
    const parts=[...new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(text)].map(p=>p.segment);
    const next=[...this.#parts.slice(0,start),...parts,...this.#parts.slice(end)];
    if(Buffer.byteLength(next.join(""))>1023){this.invalid();return;}
    this.#parts.fill("");this.#parts=next;this.mask(start+parts.length);this.changed();
  }
  override handlePaste(event:PasteEvent):void{this.insertText(Buffer.from(event.bytes).toString("utf8").replace(/\r?\n$/u,""));}
  override deleteSelection():boolean{const selection=this.getSelection();if(!selection)return false;return this.removeSecretRange(selection.start,selection.end);}
  override deleteCharBackward():boolean{return this.hasSelection()?this.deleteSelection():this.removeSecretRange(this.cursorOffset-1,this.cursorOffset);}
  override deleteChar():boolean{return this.hasSelection()?this.deleteSelection():this.removeSecretRange(this.cursorOffset,this.cursorOffset+1);}
  override deleteToLineStart():boolean{return this.removeSecretRange(0,this.cursorOffset);}
  override deleteToLineEnd():boolean{return this.removeSecretRange(this.cursorOffset,this.#parts.length);}
  override deleteLine():boolean{return this.removeSecretRange(0,this.#parts.length);}
  override deleteWordBackward():boolean{let i=this.cursorOffset;while(i>0&&/\s/u.test(this.#parts[i-1]!))i--;while(i>0&&!/\s/u.test(this.#parts[i-1]!))i--;return this.removeSecretRange(i,this.cursorOffset);}
  override deleteWordForward():boolean{let i=this.cursorOffset;while(i<this.#parts.length&&!/\s/u.test(this.#parts[i]!))i++;while(i<this.#parts.length&&/\s/u.test(this.#parts[i]!))i++;return this.removeSecretRange(this.cursorOffset,i);}
  override undo():boolean{return false;}
  override redo():boolean{return false;}
  private removeSecretRange(start:number,end:number):boolean{if(start<0||start>=this.#parts.length||end<=start)return false;this.#parts.splice(start,end-start).fill("");this.mask(start);this.changed();return true;}
  private mask(cursor:number):void{super.value="•".repeat(this.#parts.length);this.cursorOffset=cursor;this.emit(InputRenderableEvents.INPUT,this.value);}
  protected override destroyOwnedResources():void{this.#parts.fill("");this.#parts=[];super.destroyOwnedResources();}
}
