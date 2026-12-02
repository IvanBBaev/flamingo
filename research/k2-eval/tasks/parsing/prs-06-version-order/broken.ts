// Near miss: compares numeric pre-release identifiers as strings ("12" < "3").
const cmp = (x: number | string, y: number | string): -1 | 0 | 1 => (x < y ? -1 : x > y ? 1 : 0);

export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const split = (v: string): { core: number[]; pre: string[] } => {
    const noBuild = v.split('+')[0] ?? '';
    const dash = noBuild.indexOf('-');
    const core = (dash === -1 ? noBuild : noBuild.slice(0, dash)).split('.').map(Number);
    const pre = dash === -1 ? [] : noBuild.slice(dash + 1).split('.');
    return { core, pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < 3; i += 1) {
    const c = cmp(x.core[i] ?? 0, y.core[i] ?? 0);
    if (c !== 0) return c;
  }
  if (x.pre.length === 0 && y.pre.length === 0) return 0;
  if (x.pre.length === 0) return 1;
  if (y.pre.length === 0) return -1;
  const n = Math.min(x.pre.length, y.pre.length);
  for (let i = 0; i < n; i += 1) {
    const p = x.pre[i] ?? '';
    const q = y.pre[i] ?? '';
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    let c: -1 | 0 | 1;
    if (pn && !qn) c = -1;
    else if (qn && !pn) c = 1;
    else c = cmp(p, q);
    if (c !== 0) return c;
  }
  return cmp(x.pre.length, y.pre.length);
}
