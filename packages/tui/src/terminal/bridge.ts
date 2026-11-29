import type { EmbeddedTerminalRenderable } from "@opentui/core";
import { EngineClient, asError } from "../ipc/client.js";
import type { CreateOptions, SessionEvent } from "../ipc/messages.js";

export type TerminalState = "idle" | "starting" | "ssh_running" | "exited" | "failed" | "closing";
export interface TerminalStatus { state: TerminalState; message: string }

/** No output decoding, terminal emulation or authentication inference lives here. */
export class TerminalBridge {
  session: number | undefined;
  status: TerminalStatus = { state: "idle", message: "Enter an SSH alias or hostname to connect." };
  private desiredSize: { cols: number; rows: number } | undefined;
  private resizing = false;
  private disposed = false;
  private pendingCreate: Promise<number> | undefined;

  constructor(
    private client: EngineClient,
    readonly terminal: EmbeddedTerminalRenderable,
    private changed: (status: TerminalStatus) => void,
  ) {
    terminal.onData = (bytes) => {
      if (this.session === undefined || this.status.state !== "ssh_running") return;
      try { client.input(this.session, bytes); }
      catch (error) { this.report({ ...this.status, message: asError(error).message }); }
    };
    terminal.onTerminalResize = (cols, rows) => {
      this.desiredSize = { cols, rows };
      void this.flushResize();
    };
  }

  async connect(options: Omit<CreateOptions, "cols" | "rows">): Promise<void> {
    if (this.disposed || this.status.state === "starting" || this.status.state === "closing") return;
    if (this.session !== undefined) await this.client.close(this.session);
    if (this.disposed) return;
    this.session = undefined;
    this.report({ state: "starting", message: "Starting OpenSSH…" });
    try {
      // A reconnect starts a new terminal session, including modes left by a
      // disconnected full-screen program. These are VT reset sequences.
      this.terminal.write("\x1bc\x1b[3J");
      this.pendingCreate = this.client.create({ ...options, cols: this.terminal.width, rows: this.terminal.height }, {
        created: (session) => {
          this.session = session;
          if (!this.disposed) this.report({ state: "ssh_running", message: "SSH process running · authentication and host checks in terminal" });
        },
        data: (bytes) => { if (!this.disposed) this.terminal.write(bytes); },
        event: (event) => this.onEvent(event),
      });
      await this.pendingCreate;
      if (!this.disposed) await this.flushResize();
    } catch (error) { if (!this.disposed) this.report({ state: "failed", message: asError(error).message }); }
    finally { this.pendingCreate = undefined; }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.terminal.onData = undefined;
    this.terminal.onTerminalResize = undefined;
    await this.pendingCreate?.catch(() => {});
    if (this.session !== undefined) {
      const session = this.session;
      this.session = undefined;
      this.report({ state: "closing", message: "Closing SSH session…" });
      await this.client.close(session);
    }
  }

  engineFailed(message: string): void {
    this.session = undefined;
    this.report({ state: "failed", message });
    this.terminal.blur();
  }

  private async flushResize(): Promise<void> {
    if (this.resizing || this.session === undefined || this.disposed || this.status.state !== "ssh_running") return;
    this.resizing = true;
    try {
      while (this.desiredSize && this.session !== undefined) {
        const size = this.desiredSize;
        this.desiredSize = undefined;
        await this.client.resize(this.session, size.cols, size.rows);
      }
    } catch (error) {
      if (this.status.state === "ssh_running") this.report({ ...this.status, message: asError(error).message });
    } finally { this.resizing = false; }
  }

  private onEvent(event: SessionEvent): void {
    if (this.disposed) return;
    if (event.type === "exit") {
      this.session = undefined;
      const reason = event.signal ? `signal ${event.signal}` : `code ${event.code ?? "unknown"}`;
      this.report({ state: "exited", message: `SSH exited (${reason}) · Reconnect / Ctrl+Shift+R` });
    } else this.report({ ...this.status, message: event.message });
  }

  private report(status: TerminalStatus): void {
    this.status = status;
    this.changed(status);
  }
}
