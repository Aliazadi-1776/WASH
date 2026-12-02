import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopClipboard } from "./desktop-clipboard.js";

test("desktop clipboard IPC preserves Unicode, PRIMARY, limits and malformed reply recovery", {skip:process.platform==="win32"}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),"wash-clipboard-test-")), path=join(dir,"clipboard.sock");
  const values:Record<string,string>={}; let malformed=false;
  const peers=new Set<Socket>();
  const server=createServer(socket=>{
    peers.add(socket);socket.once("close",()=>peers.delete(socket));
    let data="";
    socket.setEncoding("utf8");socket.on("data",bytes=>{
      data+=bytes;if(!data.includes("\n"))return;
      const request=JSON.parse(data.slice(0,data.indexOf("\n"))) as {operation:string;selection:string;text:string};
      if(malformed){socket.end("null\n");return;}
      if(request.operation==="write"){values[request.selection]=request.text;socket.end('{"status":"written"}\n');}
      else socket.end(JSON.stringify({status:"read",text:values[request.selection]??""})+"\n");
    });
  });
  await new Promise<void>(resolve=>server.listen(path,resolve));
  const clipboard=desktopClipboard(path);
  t.after(async()=>{await clipboard.dispose();for(const peer of peers)peer.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(dir,{recursive:true,force:true});});
  assert.equal((await clipboard.writeText("سرور\n_W ✓",{selection:"primary"})).status,"written");
  const result=await clipboard.read({selection:"primary",preferredTypes:["text/plain"]});
  assert.equal(result.status,"read");if(result.status==="read")assert.equal(Buffer.from(result.representation.bytes).toString(),"سرور\n_W ✓");
  assert.equal((await clipboard.clear({selection:"primary"})).status,"cleared");
  assert.equal(values.primary,"");
  assert.equal((await clipboard.writeText("x".repeat(1024*1024+1))).status,"failed");
  values.clipboard="x".repeat(1024*1024+1);
  assert.equal((await clipboard.read({preferredTypes:["text/plain"]})).status,"limit-exceeded");
  malformed=true;assert.equal((await clipboard.read({preferredTypes:["text/plain"]})).status,"failed");
});

test("desktop clipboard cancellation and disposal close pending IPC without leaking sockets", {skip:process.platform==="win32"}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),"wash-clipboard-cancel-")),path=join(dir,"clipboard.sock");
  const peers=new Set<Socket>();const server=createServer(socket=>{peers.add(socket);socket.once("close",()=>peers.delete(socket));});
  await new Promise<void>(resolve=>server.listen(path,resolve));
  const clipboard=desktopClipboard(path);
  t.after(async()=>{await clipboard.dispose();for(const peer of peers)peer.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(dir,{recursive:true,force:true});});
  const controller=new AbortController();
  const pending=clipboard.read({preferredTypes:["text/plain"],signal:controller.signal});controller.abort();
  assert.equal((await pending).status,"cancelled");
  const disposed=clipboard.read({preferredTypes:["text/plain"]});await clipboard.dispose();
  assert.equal((await disposed).status,"cancelled");
  assert.equal((await clipboard.writeText("after close")).status,"cancelled");
});
