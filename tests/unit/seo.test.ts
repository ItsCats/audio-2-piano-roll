// Search pages (src/seo/catalog.ts) and the build step that writes them as HTML (scripts/seo-prerender.ts).
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOME, LANDING_PAGES, PUBLIC_ROUTES, ROUTE_META, headFor } from '../../src/seo/catalog';
import { fileFor, headTags, pageFor, sitemap } from '../../scripts/seo-prerender';
import { routeIsIsolated } from '../../src/lib/isolation';

const SHELL = `<!doctype html><html lang="en"><head>
    <meta name="description" content="old" />
    <title>Piano2Vision</title>
  <script type="module" crossorigin src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>`;

describe('search pages: facts', () => {
  it('every public page has its own title, description and canonical address', () => {
    const titles = new Set<string>();
    for (const r of PUBLIC_ROUTES) {
      const h = headFor(r);
      expect(h.noindex).toBeFalsy();
      expect(h.title.length).toBeLessThanOrEqual(65);
      expect(h.description.length).toBeGreaterThan(50);
      expect(h.description.length).toBeLessThanOrEqual(160);
      expect(h.canonical).toBe(r === '/' ? 'https://piano2vision.com/' : `https://piano2vision.com${r}`);
      expect(titles.has(h.title)).toBe(false);
      titles.add(h.title);
    }
  });

  it('landing pages are complete and link only to each other', () => {
    const paths = new Set(LANDING_PAGES.map((p) => p.path));
    expect(paths.size).toBe(LANDING_PAGES.length);
    for (const p of LANDING_PAGES) {
      expect(p.path).toMatch(/^\/[a-z0-9-]+$/);
      expect(p.steps.length).toBeGreaterThanOrEqual(3);
      expect(p.faqs.length).toBeGreaterThanOrEqual(3);
      for (const r of p.related) expect(paths.has(r), `${p.path} → ${r}`).toBe(true);
      // the app sends the isolation headers for it (no reload when moving on to Import)
      expect(routeIsIsolated(p.path)).toBe(true);
    }
  });

  it('netlify.toml sends the isolation headers for every landing page', () => {
    const toml = fs.readFileSync('netlify.toml', 'utf8');
    for (const p of LANDING_PAGES) expect(toml).toContain(`for = "${p.path}"`);
  });

  it('app-only pages and unknown addresses stay out of search results', () => {
    for (const r of ['/studio', '/studio/abc', '/library', '/settings', '/nope']) expect(headFor(r).noindex).toBe(true);
    expect(ROUTE_META['/import'].noindex).toBeFalsy();
  });

  it('structured data matches the visible questions', () => {
    const home = headFor('/').jsonLd as { '@type': string; mainEntity?: { name: string }[]; offers?: { price: string } }[];
    expect(home.map((o) => o['@type'])).toEqual(['WebSite', 'Organization', 'WebApplication', 'HowTo', 'FAQPage']);
    expect(home[2].offers?.price).toBe('0');
    expect(home[4].mainEntity?.map((q) => q.name)).toEqual(HOME.faqs.map((f) => f.q));
    const p = LANDING_PAGES[0];
    const ld = headFor(p.path).jsonLd as { '@type': string; mainEntity?: { name: string }[] }[];
    expect(ld.map((o) => o['@type'])).toEqual(['WebPage', 'BreadcrumbList', 'HowTo', 'FAQPage']);
    expect(ld[3].mainEntity?.map((q) => q.name)).toEqual(p.faqs.map((f) => f.q));
  });
});

describe('search pages: the HTML written at build time', () => {
  it('a landing page has its head, its text and the app script', () => {
    const p = LANDING_PAGES.find((x) => x.path === '/mp3-to-midi')!;
    const html = pageFor(SHELL, p.path);
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html).toContain('<title>MP3 to MIDI Converter: Free Audio to MIDI Online</title>');
    expect(html).not.toContain('content="old"');
    expect(html).toContain('<link rel="canonical" href="https://piano2vision.com/mp3-to-midi" />');
    expect(html).toContain('<meta property="og:image" content="https://piano2vision.com/og-image.png" />');
    expect(html).toContain(`<h1 class="mt-3 text-[32px] leading-tight font-semibold text-ink-50">${p.h1}</h1>`);
    for (const f of p.faqs) expect(html).toContain(f.q);
    expect(html).toContain('src="/assets/index-abc.js"');
    expect(html.match(/application\/ld\+json/g)).toHaveLength(4);
  });

  it('Home has its steps and pictures, and every landing page links to it in words people search for', () => {
    const home = pageFor(SHELL, '/');
    expect(home).toContain('<h2 class="text-[20px] font-semibold text-ink-50">How to turn a song into piano notes</h2>');
    for (const s of HOME.steps) expect(home).toContain(s.name);
    for (const p of HOME.pictures) {
      expect(home).toContain(`src="${p.src}"`);
      expect(fs.existsSync(`public${p.src}`)).toBe(true);
    }
    for (const p of LANDING_PAGES) expect(pageFor(SHELL, p.path)).toContain(`href="/">${HOME.link}</a>`);
  });

  it('the bare app page is empty and kept out of search', () => {
    const html = pageFor(SHELL, null);
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).not.toContain('rel="canonical"');
  });

  it('text and structured data are escaped', () => {
    const tags = headTags({ title: 'A & B <x>', description: 'say "hi"', canonical: 'https://piano2vision.com/', image: 'i', alternates: [], jsonLd: [{ a: '</script><b>' }] });
    expect(tags).toContain('<title>A &amp; B &lt;x&gt;</title>');
    expect(tags).toContain('content="say &quot;hi&quot;"');
    expect(tags).not.toContain('</script><b>');
  });

  it('file names and the sitemap', () => {
    expect(fileFor('/')).toBe('index.html');
    expect(fileFor('/mp3-to-midi')).toBe('mp3-to-midi.html');
    const xml = sitemap('2026-12-05');
    expect(xml.match(/<url>/g)).toHaveLength(PUBLIC_ROUTES.length * 7); // in seven languages (src/i18n)
    expect(xml).toContain('<loc>https://piano2vision.com/compare</loc><lastmod>2026-12-05</lastmod>');
  });
});
