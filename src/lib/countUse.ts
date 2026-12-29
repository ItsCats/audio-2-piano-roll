/**
 * Anonymous counts of finished imports and saved exports (Privacy page, "Import and export counts"): one
 * small request per import or export that says only which of the two it was, its type ("import, midi"), the kind
 * of device (phone, tablet or computer) and, for an import, whether it became piano, a piano cover or guitar tab.
 * No song name, no file, no ID of the person, browser or song; no cookies and nothing stored here.
 *
 * Sent on piano2vision.com only (like the visit counts, analytics.ts), and not at all when the browser asks
 * not to be tracked (Global Privacy Control or Do Not Track). A failed request is ignored: counting must
 * never get in the way of an import or export.
 */
import { analyticsAllowed } from './analytics';
import type { Song, SongSource } from './music/types';
import { isAppleMobile, isPhoneOrTablet, pageDeviceInfo, type DeviceInfo } from './transcription/backendChoice';
import type { ExportKind, ImportKind, UseDevice, UsePart } from './useKinds';

type Nav = { globalPrivacyControl?: boolean; doNotTrack?: string | null };

export function countingAllowed(host: string, nav: Nav): boolean {
  return analyticsAllowed(host) && nav.globalPrivacyControl !== true && nav.doNotTrack !== '1';
}

export function deviceKind(d: DeviceInfo): UseDevice {
  if (!isPhoneOrTablet(d)) return 'computer';
  if (isAppleMobile(d.ua, d.maxTouchPoints)) return /iPhone|iPod/.test(d.ua) ? 'phone' : 'tablet';
  // Android tablets leave "Mobile" out
  return d.mobile || /Mobile/i.test(d.ua) ? 'phone' : 'tablet';
}

function send(e: 'import' | 'export', k: string, p?: UsePart): void {
  try {
    if (typeof location === 'undefined' || typeof navigator === 'undefined' || !countingAllowed(location.hostname, navigator as Nav)) return;
    void fetch('/api/count', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ e, k, d: deviceKind(pageDeviceInfo() ?? { ua: '' }), ...(p ? { p } : {}) }),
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

type Counted = Pick<Song, 'source'> & Partial<Pick<Song, 'guitar' | 'transcription' | 'pianoCover'>>;

/** What the import was turned into: guitar tab, a piano cover of a whole song, or piano. */
export const importPart = (song: Counted): UsePart => (song.guitar ? 'guitar' : song.transcription?.bandModel?.cover || song.pianoCover ? 'cover' : 'piano');

export function countImport(song: Counted): void {
  const k = importKind(song.source);
  if (k) send('import', k, importPart(song));
}

export function countExport(kind: ExportKind): void {
  send('export', kind);
}
