import test from "node:test";
import assert from "node:assert/strict";
import { FrameDecoder, Kind, MAX_PAYLOAD, encodeFrame, type Frame } from "./framing.js";
import { commandSchema, createOptionsSchema, eventSchema, responseSchema } from "./messages.js";

test("framing preserves arbitrary bytes across every split boundary", () => {
  const payload = Buffer.from([0, 255, 27, 0xc3, 0xa9, 0]);
  const bytes = Buffer.concat([encodeFrame(Kind.output, 12, payload), encodeFrame(Kind.event, 12, Buffer.from("{}"))]);
  for (let split = 0; split <= bytes.length; split++) {
    const frames: Frame[] = [];
    const decoder = new FrameDecoder();
    decoder.push(bytes.subarray(0, split), (f) => frames.push(f));
    decoder.push(bytes.subarray(split), (f) => frames.push(f));
    decoder.finish();
    assert.equal(frames.length, 2);
    assert.equal(frames[0]?.id, 12);
    assert.deepEqual(frames[0]?.payload, payload);
  }
});

test("decoder handles byte-at-a-time and maximum-size payloads", () => {
  const payload = Buffer.alloc(MAX_PAYLOAD, 0x91);
  const bytes = encodeFrame(Kind.input, 0xffff_ffff, payload);
  const decoder = new FrameDecoder();
  let result: Frame | undefined;
  for (const byte of bytes) decoder.push(Uint8Array.of(byte), (f) => { result = f; });
  decoder.finish();
  assert.deepEqual(result?.payload, payload);
  assert.throws(() => encodeFrame(Kind.input, 1, Buffer.alloc(MAX_PAYLOAD + 1)));
});

test("invalid, oversized and truncated frames fail closed", () => {
  const bytes = encodeFrame(Kind.control, 1, Buffer.from("{}"));
  for (const [offset, value] of [[0, 0], [0, 0xd7], [4, 2], [5, 255], [6, 1], [12, 255]] as const) {
    const bad = Buffer.from(bytes); bad[offset] = value;
    assert.throws(() => new FrameDecoder().push(bad, () => {}));
  }
  for (const length of [1, 8, 17]) {
    const decoder = new FrameDecoder(); decoder.push(bytes.subarray(0, length), () => {});
    assert.throws(() => decoder.finish());
  }
});

test("zero-length frames and message schemas reject ambiguous control data", () => {
  const frames: Frame[] = [];
  const decoder = new FrameDecoder();
  decoder.push(encodeFrame(Kind.input, 1, Buffer.alloc(0)), (f) => frames.push(f));
  decoder.finish(); assert.equal(frames.length, 1);
  assert.throws(() => commandSchema.parse({ type: "shutdown", extra: true }));
  assert.throws(() => responseSchema.parse({ type: "hello", protocol: 2, engineVersion: "0" }));
  assert.throws(() => eventSchema.parse({ type: "exit", code: "0", signal: null }));
  for (const target of ["-oProxyCommand=evil", "host\ncommand", "host command"]) {
    assert.throws(() => createOptionsSchema.parse({ target, cols: 80, rows: 24 }));
  }
  assert.throws(() => createOptionsSchema.parse({ target: "host", cols: 1000, rows: 1000 }));
});
