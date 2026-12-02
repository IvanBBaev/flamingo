// Near miss: reverses code points, which splits accents, modifiers and flags.
export function reverseText(text: string): string {
  return Array.from(text).reverse().join('');
}
