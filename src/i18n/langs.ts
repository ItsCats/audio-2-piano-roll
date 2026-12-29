/** The site's languages and their addresses: English at /, the others under /ja, /es, /de, /fr, /pt and /ko. Plain data. */
export const LANGS = [
  { code: 'en', name: 'English', locale: 'en-US' },
  { code: 'ja', name: '日本語', locale: 'ja-JP' },
  { code: 'es', name: 'Español', locale: 'es-ES' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE' },
  { code: 'fr', name: 'Français', locale: 'fr-FR' },
  { code: 'pt', name: 'Português', locale: 'pt-BR' },
  { code: 'ko', name: '한국어', locale: 'ko-KR' },
] as const;
export type Lang = (typeof LANGS)[number]['code'];

const PREFIX = /^\/(ja|es|de|fr|pt|ko)(?=\/|$)/;

/** The language in an address (null: none, English or a page without one of its own). */
export const langOfPath = (path: string): Lang | null => (PREFIX.exec(path)?.[1] as Lang | undefined) ?? null;
/** The address without its language: /ja/import → /import. */
export const withoutLang = (path: string): string => path.replace(PREFIX, '') || '/';
/** The address in a language: /import → /ja/import. */
export const inLang = (path: string, lang: Lang): string => {
  const p = withoutLang(path);
  return lang === 'en' ? p : p === '/' ? `/${lang}/` : `/${lang}${p}`;
};
export const isLang = (x: unknown): x is Lang => LANGS.some((l) => l.code === x);
/** The first of the browser's languages the site has ("ja-JP" → ja); null: none before English. */
export function browserLang(wanted: readonly string[]): Lang | null {
  for (const w of wanted) {
    const c = w.toLowerCase().split('-')[0];
    if (isLang(c)) return c;
  }
  return null;
}
