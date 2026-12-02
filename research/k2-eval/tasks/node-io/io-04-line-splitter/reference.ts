import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

export function createLineSplitter(): Transform {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  const emitLines = (stream: Transform): void => {
    let start = 0;
    let end = pending.indexOf('\n', start);
    while (end >= 0) {
      const line = pending.slice(start, end);
      stream.push(line.endsWith('\r') ? line.slice(0, -1) : line);
      start = end + 1;
      end = pending.indexOf('\n', start);
    }
    pending = pending.slice(start);
  };
  return new Transform({
    readableObjectMode: true,
    transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
      pending += decoder.write(chunk);
      emitLines(this);
      callback();
    },
    flush(callback: TransformCallback): void {
      pending += decoder.end();
      emitLines(this);
      if (pending !== '') this.push(pending);
      callback();
    },
  });
}
