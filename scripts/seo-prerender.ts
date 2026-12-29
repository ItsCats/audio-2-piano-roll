/**
 * Build step: one HTML file per public page, with that page's <title>, description, canonical link,
 * link-preview tags, structured data (JSON-LD) and its text already in the page, so search engines
 * and AI assistants that don't run JavaScript can read it. The app replaces the text with the real
 * page as soon as it starts (createRoot in src/main.tsx), so people see the same words either way.
 *
 *   dist/index.html            Home
 *   dist/<route>.html          every other public page (Netlify serves /import from import.html)
 *   dist/ja/…, es, de, ko      the same pages in the other languages (src/i18n), linked with hreflang
 *   dist/sitemap.xml           every public page in every language
 *   dist/app.html              the bare app for every other address (netlify.toml's single-page rule),
 *                              kept out of search results (noindex)
 *
 * Page facts and text: src/seo/catalog.ts (shared with the app, so the two can't drift apart).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { deep, keyOf } from '../src/i18n/format.ts';
import { LANGS, inLang, type Lang } from '../src/i18n/langs.ts';
import { CANONICAL_ORIGIN, HOME as HOME_EN, LANDING_PAGES as LANDING_EN, PUBLIC_ROUTES, headFor, headIn, type Head } from '../src/seo/catalog.ts';
import { messagesFor } from './i18n-plugin.ts';
import type { LandingPage } from '../src/seo/types.ts';

/** The language of the page being written, and the texts in it (the app's own translations). */
let now: { lang: Lang; t: (s: string) => string; HOME: typeof HOME_EN; LANDING_PAGES: LandingPage[] };
export function writeIn(lang: Lang): void {
  const m = lang === 'en' ? null : messagesFor(lang).m;
  const t = (s: string): string => m?.[keyOf(s)] ?? s;
  now = { lang, t, HOME: deep(HOME_EN, t), LANDING_PAGES: deep(LANDING_EN, t) };
}
writeIn('en');
const url = (p: string): string => esc(inLang(p, now.lang));

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON inside <script>: no "</script>" or "<!--" can end it early */
const ldJson = (o: unknown): string => JSON.stringify(o).replace(/</g, '\\u003c');

export function headTags(h: ReturnType<typeof headIn>): string {
  const { t: tr } = now;
  const t = [
    `<title>${esc(h.title)}</title>`,
    `<meta name="description" content="${esc(h.description)}" />`,
    h.noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${esc(h.canonical)}" />`,
    '<meta property="og:site_name" content="Piano2Vision" />',
    '<meta property="og:type" content="website" />',
    `<meta property="og:locale" content="${LANGS.find((l) => l.code === now.lang)!.locale.replace('-', '_')}" />`,
    ...h.alternates.map((a) => `<link rel="alternate" hreflang="${a.lang}" href="${esc(a.href)}" />`),
    `<meta property="og:title" content="${esc(h.title)}" />`,
    `<meta property="og:description" content="${esc(h.description)}" />`,
    `<meta property="og:url" content="${esc(h.canonical)}" />`,
    `<meta property="og:image" content="${esc(h.image)}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="' + esc(tr('Piano2Vision: falling notes on a piano keyboard')) + '" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    ...h.jsonLd.map((o) => `<script type="application/ld+json">${ldJson(o)}</script>`),
  ];
  return t.map((l) => `    ${l}`).join('\n');
}

// ------------------------------------------------------------------ page text (no JavaScript)

const A = 'text-accent-400 hover:text-accent-300';

function header(): string {
  const links = [
    ['/', now.t('Home')],
    ['/import', now.t('Import music')],
    ...now.LANDING_PAGES.map((p) => [p.path, p.nav]),
    ['/accuracy', now.t('How accurate is it?')],
  ];
  return `<header class="border-b border-ink-800 px-5 py-4 md:px-10"><nav aria-label="${esc(now.t('Main'))}" class="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-300"><a href="${url('/')}" class="mr-2 text-[15px] font-semibold text-ink-50">Piano2Vision</a>${links
    .slice(1)
    .map(([to, label]) => `<a href="${url(to)}" class="hover:text-ink-100">${esc(label)}</a>`)
    .join('')}</nav></header>`;
}

function footer(route: string): string {
  return `<footer class="mx-auto max-w-5xl px-5 pb-10 text-[12px] text-ink-400 md:px-10"><p>${esc(now.t('Free · No sign-up'))} · <a class="${A}" href="https://www.youtube.com/@Piano2Vision">${esc(now.t('Tutorials on YouTube'))}</a> · <a class="${A}" href="${url('/credits')}">${esc(now.t('Credits & licenses'))}</a> · <a class="${A}" href="${url('/privacy')}">${esc(now.t('Privacy'))}</a> · <a class="${A}" href="${url('/terms')}">${esc(now.t('Terms'))}</a></p><p class="mt-2">${LANGS.map((l) => `<a class="${A}" hreflang="${l.code}" lang="${l.code}" href="${esc(inLang(route, l.code))}">${l.name}</a>`).join(' · ')}</p></footer>`;
}

function faqHtml(faqs: { q: string; a: string }[]): string {
  return `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(now.t('Questions people ask'))}</h2>${faqs
    .map((f) => `<h3 class="mt-4 text-[15px] font-semibold text-ink-100">${esc(f.q)}</h3><p class="mt-1 text-[14px] leading-relaxed text-ink-300">${esc(f.a)}</p>`)
    .join('')}</section>`;
}

function stepsHtml(steps: { name: string; text: string }[]): string {
  return `<ol class="mt-3 list-decimal pl-5 text-[14px] leading-relaxed text-ink-300">${steps
    .map((s, i) => `<li id="step-${i + 1}" class="mt-2"><strong class="text-ink-100">${esc(s.name)}.</strong> ${esc(s.text)}</li>`)
    .join('')}</ol>`;
}

function tableHtml(t: { caption: string; rows: string[][] }): string {
  const [head, ...rows] = t.rows;
  return `<div class="mt-3 overflow-x-auto"><table class="w-full text-left text-[13px] text-ink-300"><caption class="pb-2 text-left text-[12.5px] text-ink-400">${esc(t.caption)}</caption><thead><tr>${head
    .map((c) => `<th scope="col" class="border-b border-ink-700 px-2 py-2 font-semibold text-ink-100">${esc(c)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row" class="border-b border-ink-800 px-2 py-2 font-medium text-ink-100">${esc(c)}</th>` : `<td class="border-b border-ink-800 px-2 py-2">${esc(c)}</td>`)).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

export function landingHtml(p: LandingPage): string {
  const related = p.related.map((r) => now.LANDING_PAGES.find((x) => x.path === r)).filter((x): x is LandingPage => !!x);
  return [
    header(),
    `<main class="mx-auto flex max-w-3xl flex-col gap-8 px-5 py-10 md:px-10">`,
    `<div><p class="text-[12px] font-semibold tracking-[0.14em] text-accent-400 uppercase">${esc(p.eyebrow)}</p><h1 class="mt-3 text-[32px] leading-tight font-semibold text-ink-50">${esc(p.h1)}</h1><p class="mt-4 text-[16px] leading-relaxed text-ink-200">${esc(p.answer)}</p><p class="mt-5"><a class="${A} font-semibold" href="${url(p.cta.to)}">${esc(p.cta.label)} →</a></p></div>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(p.stepsTitle)}</h2>${stepsHtml(p.steps)}</section>`,
    ...p.sections.map(
      (s) =>
        `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(s.h2)}</h2>${s.body.map((b) => `<p class="mt-2 text-[14px] leading-relaxed text-ink-300">${esc(b)}</p>`).join('')}${
          s.bullets ? `<ul class="mt-2 list-disc pl-5 text-[14px] leading-relaxed text-ink-300">${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''
        }${s.table ? tableHtml(s.table) : ''}${s.note ? `<p class="mt-2 text-[12.5px] leading-relaxed text-ink-400">${esc(s.note)}</p>` : ''}</section>`,
    ),
    faqHtml(p.faqs),
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(now.t('Related'))}</h2><ul class="mt-2 text-[14px]"><li class="mt-1"><a class="${A}" href="${url('/')}">${esc(now.HOME.link)}</a></li>${related.map((r) => `<li class="mt-1"><a class="${A}" href="${url(r.path)}">${esc(r.h1)}</a></li>`).join('')}</ul></section>`,
    `</main>`,
    footer(p.path),
  ].join('');
}

export function homeHtml(): string {
  const { HOME } = now;
  return [
    header(),
    `<main class="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-10 md:px-10">`,
    `<div><p class="text-[12px] font-semibold tracking-[0.14em] text-accent-400 uppercase">${esc(now.t('Free · No sign-up'))}</p><h1 class="mt-3 text-[34px] leading-tight font-semibold text-ink-50">${esc(HOME.h1)}</h1><p class="mt-4 max-w-2xl text-[15px] leading-relaxed text-ink-300">${esc(HOME.intro)}</p><p class="mt-5"><a class="${A} font-semibold" href="${url('/import')}">${esc(now.t('Import music'))} →</a></p></div>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(HOME.stepsTitle)}</h2>${stepsHtml(HOME.steps)}<div class="mt-4 grid gap-4 md:grid-cols-2">${HOME.pictures.map((p) => `<figure><img class="h-auto w-full rounded-xl" src="${p.src}" alt="${esc(p.alt)}" width="1120" height="580" loading="lazy" /><figcaption class="mt-2 text-[13px] text-ink-300">${esc(p.caption)}</figcaption></figure>`).join('')}</div></section>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(HOME.guidesTitle)}</h2><ul class="mt-2 text-[14px] leading-relaxed text-ink-300">${now.LANDING_PAGES.map(
      (p) => `<li class="mt-2"><a class="${A} font-medium" href="${url(p.path)}">${esc(p.h1)}</a>: ${esc(p.description)}</li>`,
    ).join('')}</ul></section>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(HOME.featuresTitle)}</h2><ul class="mt-2 list-disc pl-5 text-[14px] leading-relaxed text-ink-300">${HOME.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></section>`,
    faqHtml(HOME.faqs),
    `</main>`,
    footer('/'),
  ].join('');
}

/** a short text for app pages that are public but not written for search (Import, Accuracy, legal pages) */
function simpleHtml(h: Head, route: string): string {
  return `${header()}<main class="mx-auto max-w-3xl px-5 py-10 md:px-10"><h1 class="text-[28px] font-semibold text-ink-50">${esc(h.h1 ?? h.title)}</h1><p class="mt-4 text-[15px] leading-relaxed text-ink-300">${esc(h.description)}</p></main>${footer(route)}`;
}

export function bodyFor(route: string): string {
  if (route === '/') return homeHtml();
  const landing = now.LANDING_PAGES.find((p) => p.path === route);
  return landing ? landingHtml(landing) : simpleHtml(deep(headFor(route), now.t), route);
}

/** The built index.html with this route's head and text. */
export function pageFor(shell: string, route: string | null): string {
  const h = headIn(deep(headFor(route ?? '/studio'), now.t), route ?? '/studio', now.lang);
  const head = route === null ? headTags({ ...h, title: 'Piano2Vision', noindex: true, jsonLd: [] }) : headTags(h);
  let out = shell.replace('<html lang="en">', `<html lang="${now.lang}">`).replace(/\s*<title>[^<]*<\/title>/, '').replace(/\s*<meta name="description"[^>]*>/, '');
  out = out.replace('</head>', `${head}\n  </head>`);
  return out.replace('<div id="root"></div>', `<div id="root">${route === null ? '' : bodyFor(route)}</div>`);
}

export function sitemap(lastmod: string): string {
  const at = (r: string, l: Lang) => `${CANONICAL_ORIGIN}${inLang(r, l)}`;
  const urls = PUBLIC_ROUTES.flatMap((r) => {
    const others = [...LANGS.map((g) => [g.code, at(r, g.code)]), ['x-default', at(r, 'en')]].map(([l, href]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${href}"/>`).join('');
    return LANGS.map((l) => `  <url><loc>${at(r, l.code)}</loc><lastmod>${lastmod}</lastmod>${others}</url>`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

export function fileFor(route: string, lang: Lang = 'en'): string {
  return `${lang === 'en' ? '' : `${lang}/`}${route === '/' ? 'index.html' : `${route.slice(1)}.html`}`;
}

/** main.tsx loads the language, then the app: both are fetched right away instead of one after the other. */
function shellIn(shell: string, outDir: string, lang: Lang): string {
  const dir = path.join(outDir, 'assets');
  const files = fs.readdirSync(dir);
  const want = [files.find((f) => /^App-[\w-]+\.js$/.test(f)), lang === 'en' ? undefined : files.find((f) => new RegExp(`^i18n-${lang}-[\\w-]+\\.js$`).test(f))];
  const links = want.flatMap((f) => (f ? [`    <link rel="modulepreload" crossorigin href="/assets/${f}">`] : []));
  return links.length ? shell.replace('</head>', `${links.join('\n')}\n  </head>`) : shell;
}

export function seoPrerender(): Plugin {
  let outDir = 'dist';
  return {
    name: 'piano2vision-seo-prerender',
    apply: 'build',
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const indexFile = path.join(outDir, 'index.html');
      if (!fs.existsSync(indexFile)) return; // a build without the app page (worker or test builds)
      const shell = fs.readFileSync(indexFile, 'utf8');
      if (!shell.includes('<div id="root"></div>')) return; // already done
      fs.writeFileSync(path.join(outDir, 'app.html'), pageFor(shellIn(shell, outDir, 'en'), null));
      for (const { code } of LANGS) {
        writeIn(code);
        const page = shellIn(shell, outDir, code);
        fs.mkdirSync(path.join(outDir, code === 'en' ? '.' : code), { recursive: true });
        for (const route of PUBLIC_ROUTES) fs.writeFileSync(path.join(outDir, fileFor(route, code)), pageFor(page, route));
      }
      writeIn('en');
      fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap(new Date().toISOString().slice(0, 10)));
    },
  };
}
