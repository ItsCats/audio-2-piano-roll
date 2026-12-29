/** The Privacy page names the file host exactly when the site is built with one (VITE_FILES_URL). */
import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function privacy(filesUrl: string): Promise<string> {
  vi.stubEnv('VITE_FILES_URL', filesUrl);
  vi.resetModules();
  const { default: LegalPage } = await import('../../src/pages/Legal');
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LegalPage, { page: 'privacy' }))).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
}

it('without a file host: everything comes from this site', async () => {
  const t = await privacy('');
  expect(t).toContain('all from this site');
  expect(t).not.toContain('File storage.');
});

it('with one: names it and says what it sees', async () => {
  const t = await privacy('https://files.example.pages.dev');
  expect(t).not.toContain('all from this site');
  expect(t).toContain('from our file storage at Cloudflare (files.example.pages.dev)');
  expect(t).toContain('Cloudflare sees your IP address');
});
