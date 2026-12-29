/**
 * Anonymous counts of finished imports and saved exports (Privacy page, "Import and export counts"): one
 * small request per import or export that says only which of the two it was and its type ("import, midi").
 * No song name, no file, no ID of the person, browser or song; no cookies and nothing stored here.
 *
 * Sent on piano2vision.com only (like the visit counts, analytics.ts), and not at all when the browser asks
 * not to be tracked (Global Privacy Control or Do Not Track). A failed request is ignored: counting must
 * never get in the way of an import or export.
 */
import { analyticsAllowed } from './analytics';
import type { SongSource } from './music/types';
import type { ExportKind, ImportKind } from './useKinds';

type Nav = { globalPrivacyControl?: boolean; doNotTrack?: string | null };

export function countingAllowed(host: string, nav: Nav): boolean {
  return analyticsAllowed(host) && nav.globalPrivacyControl !== true && nav.doNotTrack !== '1';
}

function send(e: 'import' | 'export', k: string): void {
  try {
    if (typeof location === 'undefined' || typeof navigator === 'undefined' || !countingAllowed(location.hostname, navigator as Nav)) return;
    void fetch('/api/count', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ e, k }),
      credentials: 'omit',
      keepalive: true,
      // the site's address only, not the page's (a Studio address has the song's local ID in it)
      referrerPolicy: 'origin',
    }).catch(() => {});
  } catch {
    /* never in the way */
  }
}

/** The type an imported song counts as; null: not an import by the user (the demo, music written in the app). */
export function importKind(source: Pick<SongSource, 'kind' | 'written'>): ImportKind | null {
  switch (source.kind) {
    case 'demo':
      return null;
    case 'midi':
      return 'midi';
    case 'score':
      return source.written ? null : 'sheet';
    case 'capture':
      return 'recording';
    default:
      return 'audio';
  }
}

export function countImport(source: Pick<SongSource, 'kind' | 'written'>): void {
  const k = importKind(source);
  if (k) send('import', k);
}

export function countExport(kind: ExportKind): void {
  send('export', kind);
}
