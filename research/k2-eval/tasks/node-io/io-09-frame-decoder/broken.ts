// Near miss: the decode loop requires more than four buffered bytes, so an empty frame at the
// very end of the input is never emitted.
import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';

export function encodeFrame(payload: Uint8Array): Buffer {
  const frame = Buffer.alloc(4 + payload.length);
  frame.writeUInt32BE(payload.length, 0);
  frame.set(payload, 4);
  return frame;
}

export function createFrameDecoder(): Transform {
  let pending: Buffer = Buffer.alloc(0);
  return new Transform({
    readableObjectMode: true,
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      while (pending.length > 4) {
        const length = pending.readUInt32BE(0);
        if (pending.length < 4 + length) break;
        this.push(Buffer.from(pending.subarray(4, 4 + length)));
        pending = pending.subarray(4 + length);
      }
      callback();
    },
    flush(callback: TransformCallback): void {
      callback(pending.length > 0 ? new Error('truncated frame') : null);
    },
  });
}
