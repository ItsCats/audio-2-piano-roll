/**
 * Build step: one HTML file per public page, with that page's <title>, description, canonical link,
 * link-preview tags, structured data (JSON-LD) and its text already in the page, so search engines
 * and AI assistants that don't run JavaScript can read it. The app replaces the text with the real
 * page as soon as it starts (createRoot in src/main.tsx), so people see the same words either way.
 *
 *   dist/index.html            Home
 *   dist/<route>.html          every other public page (Netlify serves /import from import.html)
 *   dist/sitemap.xml           every public page
 *   dist/app.html              the bare app for every other address (netlify.toml's single-page rule),
 *                              kept out of search results (noindex)
 *
 * Page facts and text: src/seo/catalog.ts (shared with the app, so the two can't drift apart).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { CANONICAL_ORIGIN, HOME, LANDING_PAGES, PUBLIC_ROUTES, headFor, type Head } from '../src/seo/catalog.ts';
import type { LandingPage } from '../src/seo/types.ts';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON inside <script>: no "</script>" or "<!--" can end it early */
const ldJson = (o: unknown): string => JSON.stringify(o).replace(/</g, '\\u003c');

export function headTags(h: Head): string {
  const t = [
    `<title>${esc(h.title)}</title>`,
    `<meta name="description" content="${esc(h.description)}" />`,
    h.noindex ? '<meta name="robots" content="noindex" />' : `<link rel="canonical" href="${esc(h.canonical)}" />`,
    '<meta property="og:site_name" content="Piano2Vision" />',
    '<meta property="og:type" content="website" />',
    `<meta property="og:title" content="${esc(h.title)}" />`,
    `<meta property="og:description" content="${esc(h.description)}" />`,
    `<meta property="og:url" content="${esc(h.canonical)}" />`,
    `<meta property="og:image" content="${esc(h.image)}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="Piano2Vision: falling notes on a piano keyboard" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    ...h.jsonLd.map((o) => `<script type="application/ld+json">${ldJson(o)}</script>`),
  ];
  return t.map((l) => `    ${l}`).join('\n');
}

// ------------------------------------------------------------------ page text (no JavaScript)

const A = 'text-accent-400 hover:text-accent-300';

function header(): string {
  const links = [
    ['/', 'Home'],
    ['/import', 'Import music'],
    ...LANDING_PAGES.map((p) => [p.path, p.nav]),
    ['/accuracy', 'How accurate is it?'],
  ];
  return `<header class="border-b border-ink-800 px-5 py-4 md:px-10"><nav aria-label="Main" class="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-300"><a href="/" class="mr-2 text-[15px] font-semibold text-ink-50">Piano2Vision</a>${links
    .slice(1)
    .map(([to, label]) => `<a href="${to}" class="hover:text-ink-100">${esc(label)}</a>`)
    .join('')}</nav></header>`;
}

function footer(): string {
  return `<footer class="mx-auto max-w-5xl px-5 pb-10 text-[12px] text-ink-400 md:px-10"><p>Free · no sign-up · runs in your browser. <a class="${A}" href="https://www.youtube.com/@Piano2Vision">Tutorials on YouTube</a> · <a class="${A}" href="/credits">Credits</a> · <a class="${A}" href="/privacy">Privacy</a> · <a class="${A}" href="/terms">Terms</a></p></footer>`;
}

function faqHtml(faqs: { q: string; a: string }[]): string {
  return `<section><h2 class="text-[20px] font-semibold text-ink-50">Questions people ask</h2>${faqs
    .map((f) => `<h3 class="mt-4 text-[15px] font-semibold text-ink-100">${esc(f.q)}</h3><p class="mt-1 text-[14px] leading-relaxed text-ink-300">${esc(f.a)}</p>`)
    .join('')}</section>`;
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
  const related = p.related.map((r) => LANDING_PAGES.find((x) => x.path === r)).filter((x): x is LandingPage => !!x);
  return [
    header(),
    `<main class="mx-auto flex max-w-3xl flex-col gap-8 px-5 py-10 md:px-10">`,
    `<div><p class="text-[12px] font-semibold tracking-[0.14em] text-accent-400 uppercase">${esc(p.eyebrow)}</p><h1 class="mt-3 text-[32px] leading-tight font-semibold text-ink-50">${esc(p.h1)}</h1><p class="mt-4 text-[16px] leading-relaxed text-ink-200">${esc(p.answer)}</p><p class="mt-5"><a class="${A} font-semibold" href="${p.cta.to}">${esc(p.cta.label)} →</a></p></div>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(p.stepsTitle)}</h2><ol class="mt-3 list-decimal pl-5 text-[14px] leading-relaxed text-ink-300">${p.steps
      .map((s, i) => `<li id="step-${i + 1}" class="mt-2"><strong class="text-ink-100">${esc(s.name)}.</strong> ${esc(s.text)}</li>`)
      .join('')}</ol></section>`,
    ...p.sections.map(
      (s) =>
        `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(s.h2)}</h2>${s.body.map((b) => `<p class="mt-2 text-[14px] leading-relaxed text-ink-300">${esc(b)}</p>`).join('')}${
          s.bullets ? `<ul class="mt-2 list-disc pl-5 text-[14px] leading-relaxed text-ink-300">${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''
        }${s.table ? tableHtml(s.table) : ''}${s.note ? `<p class="mt-2 text-[12.5px] leading-relaxed text-ink-400">${esc(s.note)}</p>` : ''}</section>`,
    ),
    faqHtml(p.faqs),
    related.length ? `<section><h2 class="text-[20px] font-semibold text-ink-50">Related</h2><ul class="mt-2 text-[14px]">${related.map((r) => `<li class="mt-1"><a class="${A}" href="${r.path}">${esc(r.h1)}</a></li>`).join('')}</ul></section>` : '',
    `</main>`,
    footer(),
  ].join('');
}

export function homeHtml(): string {
  return [
    header(),
    `<main class="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-10 md:px-10">`,
    `<div><p class="text-[12px] font-semibold tracking-[0.14em] text-accent-400 uppercase">Free · No sign-up</p><h1 class="mt-3 text-[34px] leading-tight font-semibold text-ink-50">${esc(HOME.h1)}</h1><p class="mt-4 max-w-2xl text-[15px] leading-relaxed text-ink-300">${esc(HOME.intro)}</p><p class="mt-5"><a class="${A} font-semibold" href="/import">Import music →</a></p></div>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(HOME.guidesTitle)}</h2><ul class="mt-2 text-[14px] leading-relaxed text-ink-300">${LANDING_PAGES.map(
      (p) => `<li class="mt-2"><a class="${A} font-medium" href="${p.path}">${esc(p.h1)}</a>: ${esc(p.description)}</li>`,
    ).join('')}</ul></section>`,
    `<section><h2 class="text-[20px] font-semibold text-ink-50">${esc(HOME.featuresTitle)}</h2><ul class="mt-2 list-disc pl-5 text-[14px] leading-relaxed text-ink-300">${HOME.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></section>`,
    faqHtml(HOME.faqs),
    `</main>`,
    footer(),
  ].join('');
}

/** a short text for app pages that are public but not written for search (Import, Accuracy, legal pages) */
function simpleHtml(h: Head): string {
  return `${header()}<main class="mx-auto max-w-3xl px-5 py-10 md:px-10"><h1 class="text-[28px] font-semibold text-ink-50">${esc(h.h1 ?? h.title)}</h1><p class="mt-4 text-[15px] leading-relaxed text-ink-300">${esc(h.description)}</p></main>${footer()}`;
}

export function bodyFor(route: string): string {
  if (route === '/') return homeHtml();
  const landing = LANDING_PAGES.find((p) => p.path === route);
  return landing ? landingHtml(landing) : simpleHtml(headFor(route));
}

/** The built index.html with this route's head and text. */
export function pageFor(shell: string, route: string | null): string {
  const h = headFor(route ?? '/studio');
  const head = route === null ? headTags({ ...h, title: 'Piano2Vision', noindex: true, jsonLd: [] }) : headTags(h);
  let out = shell.replace(/\s*<title>[^<]*<\/title>/, '').replace(/\s*<meta name="description"[^>]*>/, '');
  out = out.replace('</head>', `${head}\n  </head>`);
  return out.replace('<div id="root"></div>', `<div id="root">${route === null ? '' : bodyFor(route)}</div>`);
}

export function sitemap(lastmod: string): string {
  const urls = PUBLIC_ROUTES.map((r) => `  <url><loc>${r === '/' ? `${CANONICAL_ORIGIN}/` : `${CANONICAL_ORIGIN}${r}`}</loc><lastmod>${lastmod}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export function fileFor(route: string): string {
  return route === '/' ? 'index.html' : `${route.slice(1)}.html`;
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
      fs.writeFileSync(path.join(outDir, 'app.html'), pageFor(shell, null));
      for (const route of PUBLIC_ROUTES) fs.writeFileSync(path.join(outDir, fileFor(route)), pageFor(shell, route));
      fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap(new Date().toISOString().slice(0, 10)));
    },
  };
}
