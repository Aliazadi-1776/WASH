import test from "node:test";
import assert from "node:assert/strict";
import {TerminalClipboard} from "./terminal-clipboard.js";

function channel(timeout=100){let callback:((sequence:string)=>void)|undefined;const sent:string[]=[];const reader=new TerminalClipboard({subscribeOsc(fn){callback=fn;return()=>{callback=undefined;};}},{write(bytes){sent.push(Buffer.from(bytes).toString());return true;}},timeout);return {reader,sent,reply:(value:string)=>callback?.(value),listening:()=>!!callback};}
test("terminal clipboard requests use OSC52, match selections and preserve UTF-8",async()=>{
  const c=channel();const pending=c.reader.read("clipboard");assert.deepEqual(c.sent,["\x1b]52;c;?\x07"]);
  c.reply("\x1b]52;p;bm90LXRoaXM=\x07");assert.ok(c.listening());
  const text="café فارسی\nsecond line";c.reply(`\x1b]52;c;${Buffer.from(text).toString("base64")}\x1b\\`);
  const result=await pending;assert.equal(result.status,"read");if(result.status==="read")assert.equal(Buffer.from(result.representation.bytes).toString(),text);assert.equal(c.listening(),false);
});
test("terminal clipboard cancels, times out and rejects oversized replies without retaining a listener",async()=>{
  const c=channel(10);const cancelled=c.reader.read("primary");c.reader.cancel();assert.equal((await cancelled).status,"cancelled");assert.equal(c.listening(),false);
  assert.equal((await c.reader.read("clipboard")).status,"timed-out");assert.equal(c.listening(),false);
  const large=c.reader.read("clipboard");c.reply(`\x1b]52;c;${"YQ==".repeat(400000)}\x07`);assert.equal((await large).status,"limit-exceeded");assert.equal(c.listening(),false);
});
