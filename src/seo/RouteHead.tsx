/**
 * Keeps the page's <head> (title, description, canonical link, link-preview tags, structured data)
 * right while moving between pages inside the app. The first load already has them in the HTML
 * (scripts/seo-prerender.ts); this does the same for later pages, from the same facts (catalog.ts).
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { LANGS, lang, localized } from '../i18n';
import { headFor, headIn } from './catalog';

function meta(attr: 'name' | 'property', key: string, value: string | null): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (value === null) return void el?.remove();
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = value;
}

export function applyHead(pathname: string): void {
  // (pathname: without the language, the router takes it off)
  const h = headIn(localized(headFor(pathname)), pathname, lang());
  document.title = h.title;
  meta('name', 'description', h.description);
  meta('name', 'robots', h.noindex ? 'noindex' : null);
  meta('property', 'og:title', h.title);
  meta('property', 'og:description', h.description);
  meta('property', 'og:url', h.canonical);
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (h.noindex) link?.remove();
  else {
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = h.canonical;
  }
  for (const l of document.head.querySelectorAll('link[rel="alternate"][hreflang]')) l.remove();
  for (const a of h.alternates) document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'alternate', hreflang: a.lang, href: a.href }));
  meta('property', 'og:locale', LANGS.find((l) => l.code === lang())!.locale.replace('-', '_'));
  for (const s of document.head.querySelectorAll('script[type="application/ld+json"]')) s.remove();
  for (const o of h.jsonLd) {
    const s = document.createElement('script');
    s.type = 'application/ld+json';
    s.textContent = JSON.stringify(o);
    document.head.appendChild(s);
  }
}

export function RouteHead() {
  const { pathname } = useLocation();
  useEffect(() => applyHead(pathname), [pathname]);
  return null;
}
