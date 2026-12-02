import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from "node:child_process";
import { EventEmitter } from "node:events";
import { once } from "node:events";
import { FrameDecoder, Kind, MAX_PAYLOAD, encodeFrame, type Frame } from "./framing.js";
import { commandSchema, createOptionsSchema, responseSchema, eventSchema, type Command, type CreateOptions, type Response, type SessionSink } from "./messages.js";

import type {AppConfig,Profile,SavedLayout,SshEntries} from "./settings.js";

import {eventSchema as fileEventSchema,type FileRequest,type FileData,type FileEvent} from "../files/schema.js";

interface Pending {
  resolve: (response: Response) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  prepare?: (response: Response) => void;
}

export class EngineClient extends EventEmitter<{ fault: [Error]; files:[FileEvent] }> {
  readonly process: ChildProcessWithoutNullStreams;
  private decoder = new FrameDecoder();
  private pending = new Map<number, Pending>();
  private sinks = new Map<number, SessionSink>();
  private nextRequest = 1;
  private stopping = false;
  private failed = false;
  private exited: Promise<void>;

  constructor(executable: string, options: SpawnOptionsWithoutStdio = {}) {
    super();
    this.process = spawn(executable, [], { ...options, stdio: "pipe", windowsHide: true });
    this.exited = new Promise((resolve) => this.process.once("close", () => resolve()));
    this.process.stdout.on("data", (chunk: Buffer) => {
      try { this.decoder.push(chunk, (frame) => this.accept(frame)); }
      catch { this.fail(new Error("Engine sent invalid protocol data. Restart WASH.")); }
    });
    this.process.stdout.on("end", () => {
      try { this.decoder.finish(); }
      catch (error) { this.fail(asError(error)); }
    });
    // Engine diagnostics contain no terminal content. Drain stderr without storing it.
    this.process.stderr.resume();
    this.process.stdin.on("error", () => {
      if (!this.stopping) this.fail(new Error("Engine input pipe closed. Restart WASH."));
    });
    this.process.on("error", () => this.fail(new Error("Cannot start wash-engine. Run the build script or check WASH_ENGINE.")));
    this.process.on("close", () => {
      if (!this.stopping) this.fail(new Error("The WASH engine exited. Restart WASH."));
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error("The WASH engine has stopped."));
      }
      this.pending.clear();
    });
  }

  async hello(): Promise<void> {
    const reply = await this.request({ type: "hello", protocol: 1 });
    if (reply.type !== "hello") throw new Error("WASH engine handshake failed.");
  }

  async create(options: CreateOptions, sink: SessionSink): Promise<number> {
    const parsed = createOptionsSchema.safeParse(options);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid connection settings.");
    const valid = parsed.data;
    const response = await this.request({ ...valid, type: "create" }, (reply) => {
      if (reply.type === "created") {
        this.sinks.set(reply.session, sink);
        sink.created(reply.session);
      }
    });
    if (response.type !== "created") throw new Error("Unexpected session response.");
    return response.session;
  }

  async files(request:FileRequest):Promise<FileData>{const reply=await this.request({type:"files",request});if(reply.type!=="files")throw new Error("Unexpected file response.");return reply.data;}

  async getConfig():Promise<AppConfig>{return this.configRequest({type:"config_get"});}
  async saveProfile(profile:Profile,password?:string,forget=false):Promise<AppConfig>{return this.configRequest({type:"profile_save",profile,...(password===undefined?{}:{password}),...(forget?{forget_password:true}:{})});}
  async importProfiles(profiles:Profile[]):Promise<AppConfig>{return this.configRequest({type:"profile_import",profiles});}
  async deleteProfile(id:string):Promise<AppConfig>{return this.configRequest({type:"profile_delete",id});}
  async saveLayout(layout:SavedLayout):Promise<AppConfig>{return this.configRequest({type:"layout_save",layout});}
  async deleteLayout(id:string):Promise<AppConfig>{return this.configRequest({type:"layout_delete",id});}
  async importSsh(path?:string):Promise<SshEntries>{const response=await this.request({type:"ssh_import",...(path?{path}:{})});if(response.type!=="ssh_entries")throw new Error("Unexpected SSH import response.");return response;}
  private async configRequest(command:Command):Promise<AppConfig>{const response=await this.request(command);if(response.type!=="config")throw new Error("Unexpected config response.");return response.config;}

  input(session: number, bytes: Uint8Array): void {
    if (!this.sinks.has(session)) return;
    if (this.process.stdin.writableLength + bytes.byteLength + 512 > 2 * 1024 * 1024) {
      throw new Error("SSH input queue is full. Wait for the remote program to accept input.");
    }
    for (let i = 0; i < bytes.byteLength; i += MAX_PAYLOAD) {
      this.send(Kind.input, session, bytes.subarray(i, i + MAX_PAYLOAD));
    }
  }

  async resize(session: number, cols: number, rows: number): Promise<void> {
    await this.request({ type: "resize", session, cols, rows });
  }

  async close(session: number): Promise<void> {
    await this.request({ type: "close", session });
    this.sinks.delete(session);
  }

  async shutdown(): Promise<void> {
    if (this.stopping) return this.exited;
    this.stopping = true;
    try {
      await this.request({ type: "shutdown" });
    } catch { /* A failed engine may already have exited. */ }
    this.process.stdin.end();
    const timeout = setTimeout(() => this.process.kill("SIGKILL"), 2500);
    try { await this.exited; }
    finally { clearTimeout(timeout); this.sinks.clear(); }
  }

  private request(command: Command, prepare?: Pending["prepare"]): Promise<Response> {
    const parsed = commandSchema.parse(command);
    if (this.failed || this.process.exitCode !== null || this.process.killed) return Promise.reject(new Error("The WASH engine is unavailable."));
    if (this.pending.size >= 128) return Promise.reject(new Error("Too many pending engine requests."));
    const id = this.nextRequest++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("WASH engine request timed out."));
      }, command.type==="files"?240_000:command.type==="profile_save"||command.type==="profile_delete"?40_000:10_000);
      this.pending.set(id, { resolve, reject, timer, ...(prepare ? { prepare } : {}) });
      try { this.send(Kind.control, id, Buffer.from(JSON.stringify(parsed))); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(asError(error)); }
    });
  }

  private send(kind: 1 | 3, id: number, bytes: Uint8Array): void {
    if (this.failed || this.process.stdin.destroyed) throw new Error("Engine pipe is closed.");
    // Node's writable queue is the only frontend queue. Control traffic is bounded
    // by 128 requests; input by 2 MiB. The engine's pipes provide backpressure.
    const frame=encodeFrame(kind,id,bytes);
    this.process.stdin.write(frame,()=>{frame.fill(0);});
    if(kind===Kind.control)bytes.fill(0);
  }

  private accept(frame: Frame): void {
    if (frame.kind === Kind.control) {
      const response = responseSchema.parse(JSON.parse(frame.payload.toString("utf8")));
      const pending = this.pending.get(frame.id);
      if (!pending) throw new Error("Unmatched engine response.");
      this.pending.delete(frame.id);
      clearTimeout(pending.timer);
      if (response.type === "error") pending.reject(new Error(`${response.code}: ${response.message}`));
      else { pending.prepare?.(response); pending.resolve(response); }
    } else if (frame.kind === Kind.output) {
      this.sinks.get(frame.id)?.data(frame.payload);
    } else if (frame.kind === Kind.event) {
      const raw:unknown=JSON.parse(frame.payload.toString("utf8"));
      if(raw&&typeof raw==="object"&&"type"in raw&&raw.type==="files"&&"event"in raw){this.emit("files",fileEventSchema.parse(raw.event));return;}
      const event = eventSchema.parse(raw);
      this.sinks.get(frame.id)?.event(event);
      if (event.type === "exit") this.sinks.delete(frame.id);
    } else throw new Error("Unexpected engine frame direction.");
  }

  private fail(error: Error): void {
    if (this.failed) return;
    this.failed = true;
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
    this.pending.clear();
    // Closing stdin also makes Rust clean up sessions after protocol failure.
    this.process.stdin.end();
    this.emit("fault", error);
  }
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error("WASH encountered an unexpected error.");
}

export async function waitForDrain(client: EngineClient): Promise<void> {
  if (client.process.stdin.writableNeedDrain) await once(client.process.stdin, "drain");
}
