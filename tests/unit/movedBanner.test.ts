import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MovedBanner } from '../../src/components/MovedBanner';
import { NEW_SITE_URL, isOldAddress } from '../../src/lib/site';

describe('moved banner', () => {
  it('only the old address counts as old', () => {
    expect(isOldAddress('piano2vision.netlify.app')).toBe(true);
    expect(isOldAddress('Piano2Vision.Netlify.App')).toBe(true);
    for (const h of ['piano2vision.com', 'www.piano2vision.com', 'deploy-preview-36--piano2vision.netlify.app', 'localhost', ''])
      expect(isOldAddress(h)).toBe(false);
  });

  it('shows on the old address with a link to the new site', () => {
    const html = renderToStaticMarkup(createElement(MovedBanner, { host: 'piano2vision.netlify.app' }));
    expect(html).toContain('Piano2Vision has moved to piano2vision.com');
    expect(html).toContain(`href="${NEW_SITE_URL}"`);
    expect(html).toContain('Project file');
  });

  it('shows nothing anywhere else', () => {
    expect(renderToStaticMarkup(createElement(MovedBanner, { host: 'piano2vision.com' }))).toBe('');
    expect(renderToStaticMarkup(createElement(MovedBanner, { host: 'localhost' }))).toBe('');
  });
});
