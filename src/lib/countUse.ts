/**
 * Anonymous counts of finished imports and saved exports (Privacy page, "Import and export counts"): one
 * small request per import or export that says only which of the two it was, its type ("import, midi"), the kind
 * of device (phone, tablet or computer) and, for an import, whether it became piano, a piano cover or guitar tab.
 * Also an import that failed, with the reason from a short list and its type, and the type of music, if someone
 * answers that question on the import card.
 * No song name, no file, no ID of the person, browser or song; no cookies and nothing stored here.
 *
 * Sent on piano2vision.com only (like the visit counts, analytics.ts), and not at all when the browser asks
 * not to be tracked (Global Privacy Control or Do Not Track). A failed request is ignored: counting must
 * never get in the way of an import or export.
 */
import { ANALYTICS_HOST, analyticsAllowed } from './analytics';
import type { Song, SongSource } from './music/types';
import { isAppleMobile, isPhoneOrTablet, pageDeviceInfo, type DeviceInfo } from './transcription/backendChoice';
import type { CountEvent, ExportKind, FailReason, ImportKind, MusicKind, UseDevice, UsePart } from './useKinds';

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

function send(e: CountEvent, k: string, more: { p?: UsePart; t?: ImportKind } = {}): void {
  try {
    if (typeof location === 'undefined' || typeof navigator === 'undefined' || !countingAllowed(location.hostname, navigator as Nav)) return;
    void fetch('/api/count', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ e, k, ...(e === 'music' ? {} : { d: deviceKind(pageDeviceInfo() ?? { ua: '' }) }), ...more }),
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
  if (k) send('import', k, { p: importPart(song) });
}

export function countExport(kind: ExportKind): void {
  send('export', kind);
}

/** Why an import failed, from the English message shown (the message itself is never sent: it can have a file name in it). */
export function failReason(message: string): FailReason {
  const m = message.toLowerCase();
  if (/quota|storage (is )?full|not enough space/.test(m)) return 'storage';
  if (/memory|allocat|array buffer|out of range|aborted\(\)|too heavy/.test(m)) return 'memory';
  if (/too long|minutes long|too many (notes|pages)|limit is \d+ minutes/.test(m)) return 'too-long';
  if (/download|internet|connection|network|failed to fetch|offline|http \d/.test(m)) return 'download';
  if (/no (guitar |piano |playable )?notes|nothing was left|silent|no music was found|no notes to play|has no sound/.test(m)) return 'no-notes';
  if (/not a supported|could not (decode|be read|read)|couldn’t read|can’t (be )?(read|play|decode)|cannot read|damaged|unreadable|corrupt|too large|is empty|not musicxml|password|pdf or photo of sheet music, use/.test(m)) return 'file';
  return 'other';
}

export function countFail(why: FailReason, source: Pick<SongSource, 'kind' | 'written'>): void {
  const t = importKind(source);
  if (t) send('fail', why, { t });
}

export function countMusic(kind: MusicKind): void {
  send('music', kind);
}

/** The question about the type of music is only asked where the answer is counted. */
export function askingAllowed(): boolean {
  if (typeof location === 'undefined' || typeof navigator === 'undefined') return false;
  return countingAllowed(import.meta.env.DEV ? ANALYTICS_HOST : location.hostname, navigator as Nav);
}
