export const VERSION = 1;
export const MAX_PAYLOAD = 65_536;
export const HEADER_SIZE = 16;
export const Kind = { control: 1, output: 2, input: 3, event: 4 } as const;
export type FrameKind = (typeof Kind)[keyof typeof Kind];
export interface Frame { kind: FrameKind; id: number; payload: Buffer }

export function encodeFrame(kind: FrameKind, id: number, payload: Uint8Array): Buffer {
  if (!Number.isInteger(id) || id < 0 || id > 0xffff_ffff || payload.byteLength > MAX_PAYLOAD) {
    throw new Error("Invalid WASH frame dimensions.");
  }
  const frame = Buffer.allocUnsafe(HEADER_SIZE + payload.byteLength);
  frame.write("WASH", 0, "ascii");
  frame[4] = VERSION;
  frame[5] = kind;
  frame.writeUInt16BE(0, 6);
  frame.writeUInt32BE(id, 8);
  frame.writeUInt32BE(payload.byteLength, 12);
  frame.set(payload, HEADER_SIZE);
  return frame;
}

/** Fixed header and one bounded payload, independent of pipe chunk boundaries. */
export class FrameDecoder {
  private header = Buffer.alloc(HEADER_SIZE);
  private headerOffset = 0;
  private payload: Buffer | undefined;
  private payloadOffset = 0;
  private kind: FrameKind = Kind.control;
  private id = 0;

  push(chunk: Uint8Array, accept: (frame: Frame) => void): void {
    let offset = 0;
    while (offset < chunk.byteLength) {
      if (!this.payload) {
        const count = Math.min(HEADER_SIZE - this.headerOffset, chunk.byteLength - offset);
        this.header.set(chunk.subarray(offset, offset + count), this.headerOffset);
        offset += count;
        this.headerOffset += count;
        if (this.headerOffset < HEADER_SIZE) continue;
        if (this.header.readUInt32BE(0) !== 0x57415348 || this.header[4] !== VERSION || this.header.readUInt16BE(6) !== 0) {
          throw new Error("Invalid WASH header or protocol version.");
        }
        const kind = this.header[5];
        if (kind !== 1 && kind !== 2 && kind !== 3 && kind !== 4) throw new Error("Unknown WASH frame type.");
        this.kind = kind;
        this.id = this.header.readUInt32BE(8);
        const length = this.header.readUInt32BE(12);
        if (length > MAX_PAYLOAD) throw new Error("WASH frame exceeds the 64 KiB limit.");
        this.payload = Buffer.allocUnsafe(length);
      }
      const count = Math.min(this.payload.byteLength - this.payloadOffset, chunk.byteLength - offset);
      this.payload.set(chunk.subarray(offset, offset + count), this.payloadOffset);
      offset += count;
      this.payloadOffset += count;
      if (this.payloadOffset === this.payload.byteLength) {
        const frame = { kind: this.kind, id: this.id, payload: this.payload };
        this.payload = undefined;
        this.payloadOffset = this.headerOffset = 0;
        accept(frame);
      }
    }
  }

  finish(): void {
    if (this.headerOffset || this.payload) throw new Error("Engine closed in the middle of a WASH frame.");
  }
}
