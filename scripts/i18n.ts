/**
 * npm run i18n: lists every message of the site into src/i18n/messages.json (English, by part) and says what each
 * language still misses. Parts: app (components and pages), engine (texts made in src/lib and src/state, translated
 * where they are shown), pages (the long texts: search pages, accuracy, credits, legal).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { localeFile, prose, spoken, transform, translated } from './i18n-plugin.ts';
import { LANGS } from '../src/i18n/langs.ts';

const root = path.resolve(import.meta.dirname, '..');
const ignored = new Set<string>(JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/ignore.json'), 'utf8')));
/** licenses by name, and products */
const NAMES = /^((MIT|ISC|BSD-[\w-]+|Apache-[\d.]+|MPL-[\d.]+|CC BY[\w\s.-]*|CC0|AGPL[\w.-]+)([;,&\s]|and)*)+$|^(mir_eval & librosa|SIL Open Font License 1\.1|W3C Community Final Specification Agreement)$/;
const LONG = /^src\/pages\/(Accuracy|Credits|Legal|Landing)\.tsx$/;

export async function collect(): Promise<Record<'app' | 'engine' | 'pages', Record<string, string>>> {
  const out: Record<'app' | 'engine' | 'pages', Record<string, string>> = { app: {}, engine: {}, pages: {} };
  const files: string[] = [];
  (function walk(d: string) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(p)) files.push(p);
    }
  })(path.join(root, 'src'));
  for (const f of files.sort()) {
    const rel = path.relative(root, f);
    if (!translated(f) && !spoken(f)) continue;
    const part = translated(f) ? (LONG.test(rel) ? 'pages' : 'app') : 'engine';
    for (const { msg } of transform(fs.readFileSync(f, 'utf8'), f, translated(f)).found) out[part][msg] ??= rel;
  }
  // the texts in plain data: evaluated, so numbers put in by the code are in them
  const server = await createServer({ root, cacheDir: path.join(root, 'node_modules/.vite-i18n'), server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    for (const f of ['src/seo/catalog.ts', 'src/lib/accuracyStats.ts', 'src/lib/credits.ts']) {
      const mod = (await server.ssrLoadModule(`/${f}`)) as Record<string, unknown>;
      const walk = (x: unknown, key = ''): void => {
        if (typeof x === 'string') {
          // (data has no code in it: more than names and license ids is text)
          const text = prose(x) || (/[a-z]{3}/.test(x) && /\s/.test(x) && !/^(https?:|\/)/.test(x) && !NAMES.test(x)) || /^(included|unchanged)$/.test(x);
          if (!/^(path|to|id|url|href|tool|key|related|spdx|file|src)$/.test(key) && text) out.pages[x] ??= f;
        } else if (Array.isArray(x)) for (const v of x) walk(v, key);
        else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) walk(v, k);
      };
      for (const v of Object.values(mod)) if (typeof v !== 'function') walk(v);
      if (f.includes('catalog')) for (const p of ['/s/AbCd1234', '/no-such-page']) walk((mod.headFor as (p: string) => unknown)(p));
    }
  } finally {
    await server.close();
  }
  // key names, and a line of the shortcut list that has no common word in it
  for (const m of ['{0} major', '{0} minor', 'B major', 'B minor', 'Bb major', 'Bb minor', 'B♭ major', 'B♭ minor', '← / → (edit)', '16th / 8th / quarter / half / whole', 'half step', 'full step', 'quarter step', '{0} steps', 'open {0} string', '{0} string, fret {1}', ', hammer-on', ', pull-off', ', slide', ', tapped', ', with vibrato', 'fingering', 'markings', 'pedal changes', 'bar {0}', 'reading', 'download', 'upload', 'guitar model', 'piano model', 'loading the piano model', 'separation', 'pitch detection', 'pitch detection {0} of {1}', 'singing removed (fast)', 'singing separated (fast)', 'basic model', 'band model', 'high-accuracy piano model']) out.engine[m] ??= 'src/lib/music/theory.ts';
  for (const part of Object.values(out)) for (const m of Object.keys(part)) if (ignored.has(m)) delete part[m];
  // shown in the app too, so not one of the long texts
  for (const m of ['Source code (AGPL-3.0)', 'Piano2Vision: falling notes on a piano keyboard', 'Import music', 'Credits & licenses', 'Related', 'easy', 'medium', 'hard', 'notes', 'marks', 'measures']) out.app[m] ??= 'scripts/seo-prerender.ts';
  for (const m of [...Object.keys(out.app), ...Object.keys(out.engine)]) delete out.pages[m];
  for (const m of Object.keys(out.app)) delete out.engine[m];
  return out;
}

if (process.argv[1] === import.meta.filename) {
  const all = await collect();
  fs.writeFileSync(path.join(root, 'src/i18n/messages.json'), `${JSON.stringify(all, null, 1)}\n`);
  const words = (x: Record<string, string>) => Object.keys(x).reduce((n, m) => n + m.split(/\s+/).length, 0);
  for (const [k, v] of Object.entries(all)) console.log(`${k}: ${Object.keys(v).length} messages, ${words(v)} words`);
  for (const { code } of LANGS.slice(1))
    for (const [k, v] of Object.entries(all)) {
      const f = localeFile(code, k);
      const has = fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, string>) : {};
      const miss = Object.keys(v).filter((m) => !(m in has));
      const old = Object.keys(has).filter((m) => !(m in v));
      if (miss.length || old.length) console.log(`${code}/${k}: ${miss.length} missing, ${old.length} no longer used`);
    }
  process.exit(0);
}
