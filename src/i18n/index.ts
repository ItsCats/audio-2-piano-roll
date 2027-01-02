/**
 * The site in other languages. Code is written in plain English: the build (scripts/i18n-plugin.ts) turns the text in
 * components into t() and x() calls, and lists every message (npm run i18n). Text made elsewhere (errors, progress,
 * warnings in src/lib and src/state) stays English there, also in saved songs, and goes through say() where it is shown.
 *
 * The language comes from the address and is fixed for the page load: its messages are loaded before the app's own
 * modules (main.tsx), so text in constants works too. Changing it is a page load.
 */
import { Matcher, deep, fill, keyOf } from './format';
import { LANGS, browserLang, inLang, isLang, langOfPath, withoutLang, type Lang } from './langs';

const CHOICE = 'piano2vision-lang';

let current: Lang = 'en';
let dict: Record<string, string> = {};
let templates: [string, string][] = [];
let matcher: Matcher | null = null;
const said = new Map<string, string>();

export const lang = (): Lang => current;
/** for dates and numbers */
export const locale = (): string => LANGS.find((l) => l.code === current)!.locale;

const look = (msg: string): string => {
  if (current === 'en') return msg;
  const to = dict[keyOf(msg)];
  if (to === undefined) return msg;
  if (!to.includes('{')) said.set(to, to);
  return to;
};

/** A message with its values. */
export const t = (msg: string, values?: readonly unknown[]): string => (values ? fill(look(msg), values) : look(msg));
export const raw = look;

/** A finished English text from the engine code: whole, or by the message it was made from. Anything else as it is. */
export function say<T>(text: T): T {
  if (current === 'en' || typeof text !== 'string' || !/[A-Za-z]{2}/.test(text)) return text;
  const known = said.get(text);
  if (known !== undefined) return known as T;
  let out = look(text);
  if (out === text) out = (matcher ??= new Matcher(templates)).match(text, (s) => say(s)) ?? text;
  // a line of facts: "Piano solo · Normal piano model · singing removed (fast)"
  if (out === text && text.includes(' · ') && text.length < 200) out = text.split(' · ').map((p) => say(p)).join(' · ') as string;
  // "Fingering" at the start of a sentence ← "fingering"
  if (out === text && /^[A-Z][a-z]/.test(text)) {
    const small = text[0].toLowerCase() + text.slice(1);
    const to = look(small);
    if (to !== small) out = to[0].toLocaleUpperCase() + to.slice(1);
  }
  // two sentences put together by the code
  if (out === text && /[.!?] [A-Z]/.test(text)) {
    const parts = text.split(/(?<=[.!?]) (?=[A-Z])/);
    const each = parts.map((p) => say(p));
    if (each.some((p, i) => p !== parts[i])) out = each.join(current === 'ja' ? '' : ' ');
  }
  // a list the code put together: "fingering, markings"
  if (out === text && text.length < 90 && text.includes(', ')) {
    const each = text.split(', ').map((p) => say(p));
    if (each.every((p, i) => p !== text.split(', ')[i])) out = each.join(current === 'ja' ? '、' : ', ');
  }
  if (said.size > 2000) said.clear();
  said.set(text, out);
  // (text that is already translated may come by again)
  said.set(out, out);
  return out as T;
}

/** A label in the middle of a sentence: small letters, but not in German, where names of things have capitals. */
export const lower = (s: string): string => (current === 'de' ? s : s.toLowerCase());

/** Plain data with text in it (search pages, tables). */
export const localized = <T>(data: T): T => (current === 'en' || typeof data === 'string' ? data : deep(data, say));

export interface Messages {
  m: Record<string, string>;
  /** messages with values the engine code makes: English text, translation */
  p: [string, string][];
}
export function addMessages(x: Messages): void {
  dict = { ...dict, ...x.m };
  templates = [...templates, ...x.p];
  matcher = null;
  said.clear();
}

/** The language picked by hand (null: never). */
export function chosenLang(): Lang | null {
  try {
    const v = localStorage.getItem(CHOICE);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}
export function chooseLang(l: Lang): void {
  try {
    localStorage.setItem(CHOICE, l);
  } catch {
    /* storage blocked: the address still has it */
  }
}

/** Pages without a language in their address: shared sheet music opens in the reader's own; admin is English. */
const ownPage = (path: string): boolean => /^\/(s|admin)(\/|$)/.test(path);

/** Languages a browser set to them gets right away; the others are offered theirs in a bar at the top (Language.tsx). */
const AT_ONCE: readonly Lang[] = ['ja'];

/**
 * The language of this page load. `go`: the address to open instead (someone who picked Japanese, or whose browser is
 * in Japanese and who never picked a language, opens an English address; search engines read the page in English).
 */
export function pickLang(path: string, chosen: Lang | null, wanted: readonly string[]): { lang: Lang; go?: string } {
  const here = langOfPath(path);
  if (here) return ownPage(withoutLang(path)) ? { lang: here, go: withoutLang(path) } : { lang: here };
  if (/^\/admin(\/|$)/.test(path)) return { lang: 'en' };
  if (ownPage(path)) return { lang: chosen ?? browserLang(wanted) ?? 'en' };
  const own = chosen ?? AT_ONCE.find((l) => l === browserLang(wanted));
  if (own && own !== 'en') return { lang: own, go: inLang(path, own) };
  return { lang: 'en' };
}

const load: Record<Exclude<Lang, 'en'>, () => Promise<{ default: Messages }>> = {
  ja: () => import('virtual:i18n/ja'),
  es: () => import('virtual:i18n/es'),
  de: () => import('virtual:i18n/de'),
  fr: () => import('virtual:i18n/fr'),
  pt: () => import('virtual:i18n/pt'),
  ko: () => import('virtual:i18n/ko'),
};

/** Sets the language and loads its messages; if they can't be loaded, the page stays in English. */
export async function startLang(l: Lang): Promise<void> {
  if (l === 'en') return;
  const m = await load[l]();
  setLang(l);
  addMessages(m.default);
}

export function setLang(l: Lang): void {
  current = l;
  dict = {};
  templates = [];
  matcher = null;
  said.clear();
}

export { LANGS, inLang, langOfPath, withoutLang, browserLang, type Lang };
/** An address of the app in the language shown (for full page loads; the router adds it to links itself). */
export const here = (path: string): string => (ownPage(path) ? path : inLang(path, current));
