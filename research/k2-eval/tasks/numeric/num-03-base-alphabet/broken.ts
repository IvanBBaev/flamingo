// Near miss: zero encodes as an empty string.
function checkAlphabet(alphabet: string): void {
  if (alphabet.length < 2) throw new RangeError('alphabet needs at least two digits');
  if (new Set(alphabet).size !== alphabet.length) throw new RangeError('duplicate digit');
}

export function encode(value: bigint, alphabet: string): string {
  checkAlphabet(alphabet);
  if (value < 0n) throw new RangeError('negative value');
  const base = BigInt(alphabet.length);
  let rest = value;
  let out = '';
  while (rest > 0n) {
    out = alphabet.charAt(Number(rest % base)) + out;
    rest /= base;
  }
  return out;
}

export function decode(text: string, alphabet: string): bigint {
  checkAlphabet(alphabet);
  if (text.length === 0) throw new RangeError('empty text');
  const base = BigInt(alphabet.length);
  let value = 0n;
  for (const ch of text) {
    const digit = alphabet.indexOf(ch);
    if (digit === -1) throw new RangeError(`unknown digit: ${ch}`);
    value = value * base + BigInt(digit);
  }
  return value;
}
