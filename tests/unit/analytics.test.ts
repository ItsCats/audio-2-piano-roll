import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { CF_ANALYTICS_TOKEN, CF_BEACON_SRC, analyticsAllowed, installAnalytics } from '../../src/lib/analytics';
import LegalPage from '../../src/pages/Legal';

/** A tiny stand-in for `document` (the unit tests run in Node). */
function fakeDoc() {
  const scripts: { src: string; defer: boolean; attrs: Record<string, string> }[] = [];
  const doc = {
    createElement: () => {
      const el = { src: '', defer: false, attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { el.attrs[k] = v; } };
      return el;
    },
    querySelector: (sel: string) => scripts.find((s) => sel.includes(`"${s.src}"`)) ?? null,
    head: { appendChild: (el: (typeof scripts)[number]) => scripts.push(el) },
  };
  return { doc: doc as unknown as Document, scripts };
}

describe('Cloudflare Web Analytics', () => {
  it('runs on piano2vision.com only', () => {
    expect(analyticsAllowed('piano2vision.com')).toBe(true);
    expect(analyticsAllowed('PIANO2VISION.COM')).toBe(true);
    for (const host of ['piano2vision.netlify.app', 'deploy-preview-38--piano2vision.netlify.app', 'localhost', '127.0.0.1', 'www.piano2vision.com']) {
      expect(analyticsAllowed(host)).toBe(false);
    }
  });

  it('adds the beacon once, with the site token', () => {
    const { doc, scripts } = fakeDoc();
    expect(installAnalytics(doc, 'piano2vision.com')).toBe(true);
    expect(installAnalytics(doc, 'piano2vision.com')).toBe(false);
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toBe(CF_BEACON_SRC);
    expect(scripts[0].defer).toBe(true);
    expect(JSON.parse(scripts[0].attrs['data-cf-beacon'])).toEqual({ token: CF_ANALYTICS_TOKEN, spa: true });
  });

  it('adds nothing elsewhere', () => {
    const { doc, scripts } = fakeDoc();
    expect(installAnalytics(doc, 'piano2vision.netlify.app')).toBe(false);
    expect(scripts).toHaveLength(0);
  });

  it('is described on the Privacy page', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LegalPage, { page: 'privacy' })));
    const t = html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(t).toContain('Visit counts.');
    expect(t).toContain('Cloudflare Web Analytics');
    expect(t).toContain('It sets no cookies');
    expect(t).not.toContain('no analytics');
  });
});
