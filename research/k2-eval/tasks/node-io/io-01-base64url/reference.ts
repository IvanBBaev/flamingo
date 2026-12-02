export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url');
}

export function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new TypeError('invalid base64url character');
  if (text.length % 4 === 1) throw new TypeError('invalid base64url length');
  return Buffer.from(text, 'base64url');
}
