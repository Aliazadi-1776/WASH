import { EmbeddedTerminalRenderable, type CliRenderer } from "@opentui/core";
import { EngineClient } from "../ipc/client.js";
import { TerminalBridge, type TerminalStatus } from "../terminal/bridge.js";
import {context} from "../ui/controls.js";
import type {Connection} from "../ui/connection-form.js";

export class SessionView {
  readonly terminal: EmbeddedTerminalRenderable;
  readonly bridge: TerminalBridge;
  connection: Connection | undefined;
  label = "New connection";
  customLabel = false;
  draft: string[] | undefined;
  closing = false;
  constructor(readonly id: number, renderer: CliRenderer, client: EngineClient, changed: (view: SessionView, status: TerminalStatus) => void) {
    const cols=Math.max(1,Math.min(999,renderer.width-2)),rows=Math.max(1,Math.min(250,renderer.height-3));
    this.terminal=new EmbeddedTerminalRenderable(context(renderer),{id:`terminal-${id}`,position:"absolute",left:1,top:2,width:cols,height:rows,cols,rows,maxScrollback:1024*1024,visible:false});
    this.bridge=new TerminalBridge(client,this.terminal,(status)=>changed(this,status));
  }
  async connect(connection: Connection): Promise<void> {
    this.connection=connection;if(!this.customLabel)this.label=connection.target;
    await this.bridge.connect(connection);
  }
}
