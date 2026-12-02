const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;

export function visibleWidth(text: string): number {
  let width = 0;
  for (const ch of text.replace(CSI, '')) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f || code === 0x200d || /\p{M}/u.test(ch)) continue;
    width += 1;
  }
  return width;
}
