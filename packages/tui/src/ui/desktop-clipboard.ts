import { createConnection, type Socket } from "node:net";
import type { ClipboardReadResult, HostClipboardService, HostClipboardWriteResult } from "@opentui/core";

/** Use the actual focused desktop window's clipboard, including on Wayland. */
export function desktopClipboard(path: string): HostClipboardService {
  const pending = new Set<Socket>();
  let disposed = false;
  const request = (operation: "read"|"write", selection: "clipboard"|"primary", text?: string, signal?: AbortSignal): Promise<Record<string, unknown>> => new Promise(resolve => {
    if (disposed || signal?.aborted) { resolve({status:"cancelled"}); return; }
    if (pending.size >= 8) { resolve({status:"failed"}); return; }
    const socket = createConnection(path);
    pending.add(socket);
    let data = "", complete = false;
    const finish = (value: Record<string, unknown>) => {
      if (complete) return; complete = true;
      clearTimeout(deadline);
      signal?.removeEventListener("abort", cancel); pending.delete(socket); socket.destroy(); resolve(value);
    };
    const cancel = () => finish({status:"cancelled"});
    const deadline = setTimeout(() => finish({status:"timed-out"}), 4000);
    signal?.addEventListener("abort", cancel, {once:true});
    socket.setEncoding("utf8"); socket.setTimeout(4000);
    socket.once("connect", () => socket.write(JSON.stringify({operation,selection,text})+"\n"));
    socket.on("data", bytes => {
      data += bytes;
      if (Buffer.byteLength(data) > 6*1024*1024+1024) { finish({status:"limit-exceeded"}); return; }
      const end = data.indexOf("\n");
      if (end >= 0) { try { const value:unknown=JSON.parse(data.slice(0,end)); finish(value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{status:"failed"}); } catch { finish({status:"failed"}); } }
    });
    socket.once("timeout", () => finish({status:"timed-out"}));
    socket.once("error", () => finish({status:"failed"}));
    socket.once("close", () => finish({status:disposed?"cancelled":"failed"}));
  });
  const write: HostClipboardService["writeText"] = async (text, options) => {
    if (Buffer.byteLength(text)>1024*1024) return {status:"failed",error:new Error("Copy is limited to 1 MiB.")};
    const value = await request("write", options?.selection??"clipboard", text, options?.signal);
    if (value.status==="written"||value.status==="cancelled"||value.status==="timed-out") return {status:value.status};
    return {status:"failed",error:new Error("The WASH window could not access the clipboard. Focus WASH and retry.")};
  };
  return {
    maxWriteBytes:1024*1024,
    async read(options): Promise<ClipboardReadResult> {
      const value = await request("read", options.selection??"clipboard", undefined, options.signal);
      if (value.status==="read" && typeof value.text==="string") {
        const bytes=Buffer.from(value.text);
        return bytes.length>1024*1024?{status:"limit-exceeded"}:{status:"read",representation:{mimeType:"text/plain",bytes}};
      }
      if (value.status==="empty"||value.status==="cancelled"||value.status==="timed-out"||value.status==="limit-exceeded") return {status:value.status};
      return {status:"failed",error:new Error("The desktop clipboard denied access. Focus WASH and retry.")};
    },
    writeText:write,
    async clear(options) {
      const result:HostClipboardWriteResult=await write("", options);
      if(result.status==="failed")return result;
      return {status:result.status==="written"?"cleared":result.status};
    },
    async dispose() { disposed=true; for(const socket of pending)socket.destroy(); pending.clear(); },
  };
}
