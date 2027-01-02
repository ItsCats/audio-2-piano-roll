/**
 * Plain-language facts about the sheet-music reader (src/lib/omr/homr) for the import screen. Small on purpose:
 * no reader code here, that loads only when a page is read.
 *
 * (Until 2026-12-29 there was a second, less accurate "Quick" reader, the Sheet Music Transformer, as the default
 * on phones. Songs read with it keep their notes and their label: SongSource.sheetReader.)
 */
import { isMemoryConstrained, pageDeviceInfo, type DeviceInfo } from '../transcription/backendChoice';

/** notes read with the right pitch in the right order on clean printed pages, rounded down (accuracyStats.ts SHEET_READER) */
export const READER_NOTES_RIGHT = 98;

/** A phone, tablet or low-memory device: the reader may need more memory than the browser allows a tab. */
export function readerMayBeTooHeavy(device: DeviceInfo | undefined = pageDeviceInfo()): boolean {
  return !!device && isMemoryConstrained(device);
}

/** "about a minute" for a number of seconds */
export function aboutTime(sec: number): string {
  if (sec < 50) return `about ${Math.max(10, Math.round(sec / 10) * 10)} seconds`;
  const m = Math.round(sec / 60);
  return m <= 1 ? 'about a minute' : `about ${m} minutes`;
}

/** E.g. "About 98% of notes right · 66 MB download once · about 20 seconds per page". */
export function readerFacts(s: { downloadMB: number; estSecondsPerPage: number }): string {
  return `About ${READER_NOTES_RIGHT}% of notes right · ${s.downloadMB} MB download once · ${aboutTime(s.estSecondsPerPage)} per page`;
}

/**
 * Added to a song read from a page with no tempo found (the reader writes no tempo, so it plays at
 * the default 120): shown on the import card. The Studio says it in its own words (Notes tab).
 */
export const NO_TEMPO_READ_WARNING =
  'No tempo mark was found on the page, so this plays at ♩ = 120. Set the tempo printed on your page in the Studio: Notes tab, Tempo.';

/** Said about a song whose pages have tempo changes: they were read too, and are worth a look. */
export const tempoChangesNote = (n: number): string =>
  n === 1 ? 'One tempo change printed on the page was read too. Check it on the sheet music.' : `${n} tempo changes printed on the page were read too. Check them on the sheet music.`;

/** Browsers that used the old Quick reader still keep its 24 MB: let go of it (main.tsx, once the page is idle). */
export async function dropOldReaderCache(): Promise<void> {
  try {
    for (const k of await caches.keys()) if (k.startsWith('piano2vision-omr-')) await caches.delete(k);
  } catch {
    /* no Cache API here */
  }
}
