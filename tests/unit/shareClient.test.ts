/** The app's side of share links (src/lib/share/api.ts) and what the legal pages say about them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SHARES_KEY, deleteShare, fetchShare, forgetShare, myShares, packShare, rememberShare } from '../../src/lib/share/api';
import { songToSharePayload } from '../../src/lib/share/payload';
import { demoSong } from '../../src/lib/songs';

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const share = (id: string) => ({ id, url: `https://example.org/s/${id}`, deleteToken: 'tok', title: 'Paper Lanterns', created: 1 });

describe('links remembered on this device', () => {
  beforeEach(() => vi.stubGlobal('localStorage', new MemStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('remembers, lists newest first and forgets', () => {
    rememberShare(share('AAAAAAA1'));
    rememberShare(share('AAAAAAA2'));
    expect(myShares().map((s) => s.id)).toEqual(['AAAAAAA2', 'AAAAAAA1']);
    forgetShare('AAAAAAA2');
    expect(myShares().map((s) => s.id)).toEqual(['AAAAAAA1']);
    expect(localStorage.getItem(SHARES_KEY)).toContain('AAAAAAA1');
  });

  it('ignores damaged data', () => {
    localStorage.setItem(SHARES_KEY, '{not json');
    expect(myShares()).toEqual([]);
    localStorage.setItem(SHARES_KEY, JSON.stringify([{ id: '../x', url: 1 }, share('AAAAAAA3'), null]));
    expect(myShares().map((s) => s.id)).toEqual(['AAAAAAA3']);
  });

  it('deleting sends the token and forgets the link; an already deleted link counts as deleted', async () => {
    rememberShare(share('AAAAAAA4'));
    const fetchMock = vi.fn(async () => new Response('{"error":"not_found"}', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await deleteShare(share('AAAAAAA4'));
    expect(fetchMock).toHaveBeenCalledWith('/api/share/AAAAAAA4', expect.objectContaining({ method: 'DELETE', headers: { 'X-Delete-Token': 'tok' } }));
    expect(myShares()).toEqual([]);
  });
});

describe('reading a link', () => {
  afterEach(() => vi.unstubAllGlobals());
  const respond = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('ok, removed, missing, damaged', async () => {
    const payload = songToSharePayload(demoSong(), 'easy');
    respond(200, { id: 'AbCd1234', created: 5, payload });
    const ok = await fetchShare('AbCd1234');
    expect(ok.state).toBe('ok');
    respond(404, { error: 'removed', reason: 'copyright' });
    expect(await fetchShare('AbCd1234')).toEqual({ state: 'removed', reason: 'copyright' });
    respond(404, { error: 'not_found' });
    expect(await fetchShare('AbCd1234')).toEqual({ state: 'missing' });
    respond(200, { id: 'AbCd1234', payload: { ...payload, levels: {} } });
    expect((await fetchShare('AbCd1234')).state).toBe('error');
    expect(await fetchShare('nope')).toEqual({ state: 'missing' });
  });

  it('a song too big to share is refused before uploading', () => {
    const p = songToSharePayload(demoSong(), 'easy');
    // random text doesn't compress
    (p as unknown as { title: string }).title = Array.from({ length: 800000 }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join('');
    expect(() => packShare(p)).toThrow(/too long to share/);
  });
});

describe('legal pages describe share links', () => {
  const text = async (page: 'privacy' | 'terms' | 'copyright') => {
    const { default: LegalPage } = await import('../../src/pages/Legal');
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LegalPage, { page })))
      .replace(/<[^>]+>/g, '')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/\s+/g, ' ');
  };

  it('Privacy says what is stored for a share, a report and a notice, and how to delete', async () => {
    const t = await text('privacy');
    expect(t).toContain('hashed IP address');
    expect(t).toContain('delete code');
    expect(t).toContain('Settings → My shared links');
    expect(t).toContain('to check that the request is real and legitimate');
    expect(t).toContain('3 years');
  });

  it('Terms ask sharers for the right to share, and Copyright has the notice form and counter-notices', async () => {
    const terms = await text('terms');
    expect(terms).toContain('Only share music you have the right to share');
    expect(terms).toContain('we block them from making new links');
    const c = await text('copyright');
    expect(c).toContain('Send copyright notice');
    expect(c).toContain('Counter-notice');
    expect(c).toContain('Repeat infringers');
    expect(c).not.toContain('there is no public gallery or sharing on this site');
  });
});
