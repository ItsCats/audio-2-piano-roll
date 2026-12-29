/**
 * Messages: the English text is the key. {0}, {1}… stand for values, <0>…</0> and <0/> for elements. Pure, no DOM:
 * the browser (index.ts, rich.tsx), the build (scripts/i18n-plugin.ts, seo-prerender.ts) and the tests use it.
 */
export type Dict = Map<string, string>;

/** A short key for a message, so the translations don't carry the English text too (53-bit cyrb hash). */
export function keyOf(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export const fill = (msg: string, values: readonly unknown[]): string => msg.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)] ?? ''));

const special = /[.*+?^${}()|[\]\\]/g;

/** Finds which message with values a finished text was made from: "12 notes left" ← "{0} notes left". */
export class Matcher {
  private readonly byStart = new Map<string, { re: RegExp; order: number[]; to: string; most: number }[]>();
  constructor(templates: readonly (readonly [string, string])[]) {
    // the longest fixed text first: the most exact match wins
    const fixed = (s: string) => s.replace(/\{\d+\}/g, '').length;
    for (const [from, to] of [...templates].sort((a, b) => fixed(b[0]) - fixed(a[0]))) {
      const order: number[] = [];
      const re = new RegExp(
        `^${from
          .split(/(\{\d+\})/)
          .map((p) => {
            const m = /^\{(\d+)\}$/.exec(p);
            if (!m) return p.replace(special, '\\$&');
            order.push(Number(m[1]));
            return '([\\s\\S]*?)';
          })
          .join('')}$`,
      );
      // "{0} and {1}" fits half the sentences there are: with little text of its own, only short ones count
      const own = from.replace(/\{\d+\}/g, '').replace(/[^A-Za-z]/g, '').length;
      const most = own >= 12 ? Infinity : from.length + 24 * order.length;
      const start = from.startsWith('{') ? '' : from.slice(0, 3).split('{')[0];
      const list = this.byStart.get(start);
      if (list) list.push({ re, order, to, most });
      else this.byStart.set(start, [{ re, order, to, most }]);
    }
  }
  /** `inner`: translates the values too (a message inside a message). */
  match(text: string, inner: (s: string) => string): string | null {
    for (const n of [3, 2, 1, 0])
      for (const t of this.byStart.get(text.slice(0, n)) ?? []) {
        const m = text.length <= t.most ? t.re.exec(text) : null;
        if (!m) continue;
        const values: string[] = [];
        t.order.forEach((v, i) => (values[v] = inner(m[i + 1])));
        return fill(t.to, values);
      }
    return null;
  }
}

/** Every text in plain data (pages, tables) through `t`; keys, numbers and functions stay. */
export function deep<T>(x: T, t: (s: string) => string): T {
  if (typeof x === 'string') return t(x) as T;
  if (Array.isArray(x)) return x.map((v) => deep(v, t)) as T;
  if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, deep(v, t)])) as T;
  return x;
}
