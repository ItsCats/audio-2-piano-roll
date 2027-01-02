/** The site in other languages: every message translated, addresses, and the build step that finds the text. */
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { existsSync, readFileSync } from 'node:fs';
import { LANGS, addMessages, browserLang, inLang, langOfPath, localized, pickLang, say, setLang, t, withoutLang } from '../../src/i18n';
import { keyOf } from '../../src/i18n/format';
import { x } from '../../src/i18n/rich';
import { headFor, headIn, PUBLIC_ROUTES } from '../../src/seo/catalog';
import { routeIsIsolated } from '../../src/lib/isolation';
import { localeFile, prose, transform } from '../../scripts/i18n-plugin';
import { collect } from '../../scripts/i18n';
import { fileFor, pageFor, sitemap, writeIn } from '../../scripts/seo-prerender';

const others = LANGS.slice(1).map((l) => l.code);
const read = (l: string, p: string) => JSON.parse(readFileSync(localeFile(l, p), 'utf8')) as Record<string, string>;
const marks = (s: string) => (s.match(/\{\d+\}|<\/?\d+\/?>/g) ?? []).sort().join(' ');

afterEach(() => {
  setLang('en');
  writeIn('en');
});

describe('the translations', () => {
  it('has every text of the site in every language (new text: npm run i18n, then src/i18n/locales)', async () => {
    const all = await collect();
    for (const l of others)
      for (const [part, msgs] of Object.entries(all)) {
        const has = read(l, part);
        expect(Object.keys(msgs).filter((m) => !has[m]), `${l}/${part}: not translated`).toEqual([]);
        expect(Object.keys(has).filter((m) => !(m in msgs)), `${l}/${part}: no longer on the site`).toEqual([]);
      }
  }, 60000);

  it('keeps the values and elements of each message, none crossed', () => {
    for (const l of others)
      for (const part of ['app', 'engine', 'pages'])
        for (const [from, to] of Object.entries(read(l, part))) {
          expect(marks(to), `${l}: ${from}`).toBe(marks(from));
          const open: string[] = [];
          for (const [tag, end, n] of to.matchAll(/<(\/?)(\d+)>/g)) {
            if (!end) open.push(n);
            else expect(open.pop(), `${l}: ${tag} in ${to}`).toBe(n);
          }
        }
  });
});

describe('addresses', () => {
  it('each language has its own, and English keeps the old ones', () => {
    expect([inLang('/', 'ja'), inLang('/import?tab=midi', 'de'), inLang('/ja/import', 'ko'), inLang('/ja/', 'en')]).toEqual(['/ja/', '/de/import?tab=midi', '/ko/import', '/']);
    expect([langOfPath('/es'), langOfPath('/es/studio/1'), langOfPath('/essay'), langOfPath('/import')]).toEqual(['es', 'es', null, null]);
    expect([withoutLang('/ja'), withoutLang('/ko/import'), withoutLang('/compare')]).toEqual(['/', '/import', '/compare']);
    expect([browserLang(['ko-KR', 'en']), browserLang(['it', 'en-GB', 'de']), browserLang(['pt-BR']), browserLang(['it-IT'])]).toEqual(['ko', 'en', 'pt', null]);
  });

  it('the address decides; a language picked by hand opens old links in it', () => {
    expect(pickLang('/ja/import', null, ['en'])).toEqual({ lang: 'ja' });
    // a browser in Japanese opens the site in Japanese; others are asked first
    expect(pickLang('/', null, ['ja-JP', 'en'])).toEqual({ lang: 'ja', go: '/ja/' });
    expect(pickLang('/import', null, ['ja'])).toEqual({ lang: 'ja', go: '/ja/import' });
    expect(pickLang('/import', null, ['de', 'ja'])).toEqual({ lang: 'en' });
    // an English browser with Japanese further down stays, and so do search engines
    expect(pickLang('/', null, ['en-US', 'ja'])).toEqual({ lang: 'en' });
    expect(pickLang('/', null, ['en-US'])).toEqual({ lang: 'en' });
    expect(pickLang('/studio/1', 'ko', ['en'])).toEqual({ lang: 'ko', go: '/ko/studio/1' });
    expect(pickLang('/import', 'en', ['ja'])).toEqual({ lang: 'en' });
    // shared music has one address for everyone and opens in the reader's language; admin is English
    expect(pickLang('/s/AbCd1234', null, ['de-AT'])).toEqual({ lang: 'de' });
    expect(pickLang('/admin', 'ja', ['ja'])).toEqual({ lang: 'en' });
  });

  it('is served like the English pages (netlify.toml)', () => {
    const toml = readFileSync('netlify.toml', 'utf8');
    for (const l of others) {
      expect(toml.match(new RegExp(`for = "/${l}/\\*"`, 'g'))).toHaveLength(1);
      for (const p of ['studio', 'studio/*', 'library', 'settings']) expect(toml).toContain(`from = "/${l}/${p}"\n  to = "/app.html"\n  status = 200`);
      expect(routeIsIsolated(`/${l}/import`)).toBe(true);
    }
  });
});

describe('messages', () => {
  const load = (m: Record<string, string>, p: [string, string][] = []) => {
    setLang('de');
    addMessages({ m: Object.fromEntries(Object.entries(m).map(([a, b]) => [keyOf(a), b])), p });
  };

  it('puts values and elements where the translation has them', () => {
    load({ 'Save {0} to {1}': 'In {1} {0} sichern', '{0} notes in <0>{1}</0>.<1/>': '<1/><0>{1}</0>: {0} Noten' });
    expect(t('Save {0} to {1}', ['A', 'B'])).toBe('In B A sichern');
    expect(t('Not translated {0}', [1])).toBe('Not translated 1');
    const html = renderToStaticMarkup(createElement('p', null, x('{0} notes in <0>{1}</0>.<1/>', [3, 'Lied'], [(c) => createElement('b', null, c), () => createElement('br')])));
    expect(html).toBe('<p><br/><b>Lied</b>: 3 Noten</p>');
  });

  it('say(): finds the message a finished text came from, and leaves the user’s own words alone', () => {
    load({ 'Out of memory.': 'Zu wenig Speicher.', 'Try again.': 'Versuch es noch einmal.', fingering: 'Fingersatz' }, [
      ['Page {0} of {1}', 'Seite {0} von {1}'],
      ['{0} and {1}', '{0} und {1}'],
      ['Could not read “{0}”.', '„{0}“ ließ sich nicht lesen.'],
    ]);
    expect(say('Page 2 of 14')).toBe('Seite 2 von 14');
    expect(say('Out of memory. Try again.')).toBe('Zu wenig Speicher. Versuch es noch einmal.');
    expect(say('Could not read “My (song) $1”.')).toBe('„My (song) $1“ ließ sich nicht lesen.');
    expect(say('Fingering and fingering')).toBe('Fingersatz und Fingersatz');
    expect(say('A long sentence that nobody has translated yet and that must not be cut in two')).toBe('A long sentence that nobody has translated yet and that must not be cut in two');
    expect(say('Zu wenig Speicher.')).toBe('Zu wenig Speicher.');
    expect([say(undefined), say(5), say('')]).toEqual([undefined, 5, '']);
    expect(localized({ a: ['Out of memory.'], n: 1, path: '/import' })).toEqual({ a: ['Zu wenig Speicher.'], n: 1, path: '/import' });
    setLang('en');
    expect(say('Out of memory.')).toBe('Out of memory.');
  });
});

describe('the build step', () => {
  const found = (code: string) => transform(code, 'src/components/X.tsx', true).found.map((f) => f.msg);

  it('takes whole sentences, one for each case', () => {
    expect(found('const a = <p>You have {n} {n === 1 ? "song" : "songs"} in <b>your library</b>.</p>;')).toEqual(['You have {0} song in <0>your library</0>.', 'You have {0} songs in <0>your library</0>.']);
    expect(found('const a = <button title="Save it"><Icon /> Save file</button>;')).toEqual(['Save it', 'Save file']);
    expect(found('const s = `Delete ${name}?` + (n > 1 ? " All of them." : "");')).toEqual(['Delete {0}? All of them.', 'Delete {0}?']);
  });

  it('leaves code alone', () => {
    expect(found('const a = <div className="flex items-center" id="Main" data-testid="A b">{x === "Hello there" && y}</div>;')).toEqual([]);
    expect(found('const c = { type: "Some type", path: "/import" }; el.setAttribute("aria-label", "Not here"); cn("Big Red");')).toEqual([]);
    expect([prose('flex gap-2 text-ink-50'), prose('Save file'), prose('ArrowLeft'), prose('https://a.b/c d'), prose('about 5 minutes left')]).toEqual([false, true, false, false, true]);
  });
});

describe('search pages in each language', () => {
  const shell = '<html lang="en"><head><title>x</title></head><body><div id="root"></div></body></html>';

  it('one file each, saying its language, its address and the other languages’', () => {
    for (const l of others) {
      writeIn(l);
      const html = pageFor(shell, '/mp3-to-midi');
      expect(html).toContain(`<html lang="${l}">`);
      expect(html).toContain(`<link rel="canonical" href="https://piano2vision.com/${l}/mp3-to-midi" />`);
      for (const o of LANGS) expect(html).toContain(`hreflang="${o.code}" href="https://piano2vision.com${inLang('/mp3-to-midi', o.code)}"`);
      expect(html).toContain('hreflang="x-default" href="https://piano2vision.com/mp3-to-midi"');
      expect(html).toContain(`href="/${l}/import"`);
      expect(html).not.toContain(headFor('/mp3-to-midi').title);
      expect(html).not.toContain(`"inLanguage":"en-US"`);
    }
    expect([fileFor('/', 'ja'), fileFor('/import', 'ko'), fileFor('/import')]).toEqual(['ja/index.html', 'ko/import.html', 'import.html']);
  });

  it('English pages keep their addresses; the app’s own pages stay out of search', () => {
    const h = headIn(headFor('/import'), '/import', 'en');
    expect(h.canonical).toBe('https://piano2vision.com/import');
    expect(h.alternates).toHaveLength(LANGS.length + 1);
    expect(headIn(headFor('/studio/1'), '/studio/1', 'ja').alternates).toEqual([]);
    const map = sitemap('2026-12-29');
    expect(map.match(/<url>/g)).toHaveLength(PUBLIC_ROUTES.length * LANGS.length);
    expect(existsSync('src/i18n/messages.json')).toBe(true);
  });
});
