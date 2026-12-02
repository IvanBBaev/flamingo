// Near miss: `**` must match at least one path segment instead of zero or more.
type Token =
  | { readonly kind: 'star' }
  | { readonly kind: 'one' }
  | { readonly kind: 'lit'; readonly ch: string }
  | { readonly kind: 'set'; readonly negate: boolean; readonly items: readonly string[][] };

function tokenize(seg: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < seg.length) {
    const ch = seg[i] ?? '';
    if (ch === '*') {
      tokens.push({ kind: 'star' });
      i += 1;
    } else if (ch === '?') {
      tokens.push({ kind: 'one' });
      i += 1;
    } else if (ch === '[') {
      let j = i + 1;
      const negate = seg[j] === '!';
      if (negate) j += 1;
      const first = j;
      const items: string[][] = [];
      while (j < seg.length && (seg[j] !== ']' || j === first)) {
        const lo = seg[j] ?? '';
        const hi = seg[j + 2];
        if (seg[j + 1] === '-' && hi !== undefined && hi !== ']') {
          items.push([lo, hi]);
          j += 3;
        } else {
          items.push([lo, lo]);
          j += 1;
        }
      }
      if (j >= seg.length) {
        tokens.push({ kind: 'lit', ch: '[' });
        i += 1;
      } else {
        tokens.push({ kind: 'set', negate, items });
        i = j + 1;
      }
    } else {
      tokens.push({ kind: 'lit', ch });
      i += 1;
    }
  }
  return tokens;
}

function accepts(token: Token, ch: string): boolean {
  switch (token.kind) {
    case 'one':
      return true;
    case 'lit':
      return token.ch === ch;
    case 'set': {
      const hit = token.items.some(([lo = '', hi = '']) => ch >= lo && ch <= hi);
      return hit !== token.negate;
    }
    case 'star':
      return false;
  }
}

function matchSegment(seg: string, text: string): boolean {
  const tokens = tokenize(seg);
  // ok[t] after processing k tokens: can tokens[0..k) consume text[0..t)?
  let ok: boolean[] = Array.from({ length: text.length + 1 }, (_, t) => t === 0);
  for (const token of tokens) {
    const next: boolean[] = new Array<boolean>(text.length + 1).fill(false);
    for (let t = 0; t <= text.length; t += 1) {
      if (token.kind === 'star') next[t] = ok[t] === true || (t > 0 && next[t - 1] === true);
      else if (t > 0 && ok[t - 1] === true && accepts(token, text[t - 1] ?? '')) next[t] = true;
    }
    ok = next;
  }
  return ok[text.length] === true;
}

export function matchGlob(pattern: string, path: string): boolean {
  const pats = pattern.split('/');
  const segs = path.split('/');
  // can[t]: can the pattern segments processed so far consume segs[0..t)?
  let can: boolean[] = Array.from({ length: segs.length + 1 }, (_, t) => t === 0);
  for (const pat of pats) {
    const next: boolean[] = new Array<boolean>(segs.length + 1).fill(false);
    for (let t = 0; t <= segs.length; t += 1) {
      if (pat === '**') next[t] = t > 0 && (can[t - 1] === true || next[t - 1] === true);
      else if (t > 0 && can[t - 1] === true && matchSegment(pat, segs[t - 1] ?? '')) next[t] = true;
    }
    can = next;
  }
  return can[segs.length] === true;
}
