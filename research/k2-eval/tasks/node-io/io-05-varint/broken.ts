// Near miss: the encoder uses 32-bit shift and mask operators, so values of 2^32 and above
// are truncated.
export function encodeVarint(n: number): Uint8Array {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`not encodable: ${n}`);
  const out: number[] = [];
  let rest = n;
  do {
    const group = rest & 0x7f;
    rest >>>= 7;
    out.push(rest > 0 ? group | 0x80 : group);
  } while (rest > 0);
  return Uint8Array.from(out);
}

export function decodeVarints(bytes: Uint8Array): number[] {
  const values: number[] = [];
  let value = 0;
  let scale = 1;
  let open = false;
  for (const byte of bytes) {
    value += (byte & 0x7f) * scale;
    if (byte & 0x80) {
      scale *= 128;
      open = true;
    } else {
      values.push(value);
      value = 0;
      scale = 1;
      open = false;
    }
  }
  if (open) throw new RangeError('input ends inside a varint');
  return values;
}
