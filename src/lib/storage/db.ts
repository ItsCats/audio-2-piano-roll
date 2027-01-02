/**
 * Local-first persistence (IndexedDB). Nothing leaves the browser unless the user enables
 * the optional processing backend. Large binary data (original audio, model posteriors,
 * background media) is stored separately from song metadata.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Song, SongSource, SongSummary } from '../music/types';
import type { StoredPosteriors } from '../transcription/posteriors';
import type { ReadPage } from '../omr/homr/protocol';
import { bumpNoteIds } from '../music/cleanup';
import { sanitizeHandVideo } from '../handcam/calibration';
import { sanitizeSheetData } from '../sheet/sanitize';
import { sanitizeGuitar } from '../guitar/sanitize';
import { decodePercents } from '../fileNames';

export interface MediaItem {
  id: string;
  name: string;
  type: string;
  kind: 'image' | 'video';
  blob: Blob;
  createdAt: number;
}

/**
 * An import that has started but not finished, written before any decoding so that a tab the
 * browser kills mid-analysis (out of memory, most often on phones) does not lose the recording.
 * Deleted when the import finishes, fails or is cancelled.
 */
export interface PendingImport {
  id: string;
  title: string;
  artist?: string;
  /** song source kind ('audio' file, 'capture' microphone recording, 'youtube' tab capture) */
  kind: SongSource['kind'];
  source: SongSource;
  /** the audio to import again; absent for files too large to keep a copy of */
  blob?: Blob;
  mimeType: string;
  fileName: string;
  /** Date.now() when the import started */
  startedAt: number;
  /** detection preset at the time */
  presetId: string;
  separate: boolean;
  /**
   * Sheet-music reader imports (kind 'score'): what to read again. A PDF is `blob` with the chosen
   * pages; photos are `photos` (in page order; `blob` is the first one) with their page corners.
   * Absent in older records and for audio.
   */
  sheet?: PendingSheet;
}

/**
 * A page read by an unfinished sheet-music import, next to its PendingImport (id `<import id>:page:<n>`), so the
 * import can go on after it. Written per page: the import's record, with the photos, is not written again each time.
 */
export interface PendingPage {
  id: string;
  index: number;
  page: ReadPage;
}

export type PendingSheet = (
  | { kind: 'pdf'; pages: number[] }
  | { kind: 'photo'; photos: { blob: Blob; name: string; quad: [number, number][] | null }[] }
) & {
  /** this read is already a retry after a crash, in the slower low-memory mode (one thread) */
  lowMemory?: boolean;
  /** the tempo found on the page was deleted by hand on the import screen */
  noTempo?: boolean;
  /** pages that were already read when this run started (one that got further may be tried again) */
  had?: number;
  /** the starting tempo given on the import screen (lib/score ImportTempo) */
  tempo?: { bpm: number; unit: 'q' | 'h' | 'e' | 'q.' | null; from: 'page' | 'set'; text?: string; guess?: boolean };
};

interface PVSchema extends DBSchema {
  songs: { key: string; value: Song };
  summaries: { key: string; value: SongSummary; indexes: { updatedAt: number } };
  audio: { key: string; value: { blob: Blob; name: string; type: string } };
  posteriors: { key: string; value: StoredPosteriors };
  media: { key: string; value: MediaItem };
  pending: { key: string; value: PendingImport | PendingPage };
  /** hands videos added to a song after its import (Song.handVideo, store 'handcam'), keyed by song id */
  handcam: { key: string; value: StoredHandVideo };
}

/** A hands video file (lib/handcam). */
export interface StoredHandVideo {
  blob: Blob;
  name: string;
  type: string;
  size: number;
  addedAt: number;
}

/** Name and version of the IndexedDB database (exported for the upgrade test). */
// database name predates the Piano2Vision rename; changing it would orphan users' libraries
export const DB_NAME = 'pianovision';
/** 1: songs, summaries, audio, posteriors, media. 2: + pending (interrupted imports). 3: + handcam (hands videos). */
export const DB_VERSION = 3;

let dbp: Promise<IDBPDatabase<PVSchema>> | null = null;
function db() {
  if (!dbp) {
    dbp = openDB<PVSchema>(DB_NAME, DB_VERSION, {
      // each step only adds what that version introduced: existing stores and data are kept
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('songs', { keyPath: 'id' });
          const s = d.createObjectStore('summaries', { keyPath: 'id' });
          s.createIndex('updatedAt', 'updatedAt');
          d.createObjectStore('audio');
          d.createObjectStore('posteriors');
          d.createObjectStore('media', { keyPath: 'id' });
        }
        if (oldVersion < 2 && !d.objectStoreNames.contains('pending')) {
          d.createObjectStore('pending', { keyPath: 'id' });
        }
        if (oldVersion < 3 && !d.objectStoreNames.contains('handcam')) {
          d.createObjectStore('handcam');
        }
      },
      // another tab still has the database open at the old version. A tab of this version closes it in
      // its `blocking` handler, but a tab still running the previous version of the app has no such
      // handler: every read and write here waits until that tab is closed or reloaded, so say so
      blocked() {
        setBlocked(true);
      },
      // a newer version of the app in another tab wants to upgrade: let it, reopen on next use
      blocking() {
        void dbp?.then((d) => d.close());
        dbp = null;
      },
      terminated() {
        dbp = null;
      },
    });
    dbp.then(
      () => setBlocked(false),
      () => {
        setBlocked(false);
        dbp = null;
      },
    );
  }
  return dbp;
}

let blockedNow = false;
const blockedListeners = new Set<(blocked: boolean) => void>();
function setBlocked(b: boolean) {
  if (b === blockedNow) return;
  blockedNow = b;
  for (const l of blockedListeners) l(b);
}

/**
 * Be told while the database can't be opened because another tab (an older version of the app)
 * keeps it open at the old version (the listener is called at once if that is the case now).
 * Returns the unsubscribe function.
 */
export function watchDatabaseBlocked(listener: (blocked: boolean) => void): () => void {
  blockedListeners.add(listener);
  if (blockedNow) listener(true);
  return () => blockedListeners.delete(listener);
}

/** Close the connection (tests). */
export async function closeDb(): Promise<void> {
  const p = dbp;
  dbp = null;
  if (p) (await p).close();
}

export function summarize(song: Song): SongSummary {
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    createdAt: song.createdAt,
    updatedAt: song.updatedAt,
    lastPlayedAt: song.lastPlayedAt,
    duration: song.duration,
    source: song.source,
    thumbnail: song.thumbnail,
    favorite: song.favorite,
    // a written song has no detected notes: its notes are the ones written (Hard)
    noteCount: song.source.written ? song.arrangements.hard.notes.length : song.base.length,
    bpm: song.tempo.bpm,
    keyName: song.key?.name,
    estimated: song.transcription.estimated,
  };
}

/**
 * `pendingId`: the interrupted-import record of the import that produced this song, deleted in the
 * same transaction, so a tab killed while saving leaves either the record (song not saved) or the
 * song (record gone), never both (which would offer to import the song a second time).
 */
export async function saveSong(song: Song, opts: { pendingId?: string } = {}): Promise<void> {
  const d = await db();
  if (opts.pendingId) {
    const tx = d.transaction(['songs', 'summaries', 'pending'], 'readwrite');
    await Promise.all([
      tx.objectStore('songs').put(song),
      tx.objectStore('summaries').put(summarize(song)),
      tx.objectStore('pending').delete(opts.pendingId),
      tx.objectStore('pending').delete(pageKeys(opts.pendingId)),
      tx.done,
    ]);
    return;
  }
  const tx = d.transaction(['songs', 'summaries'], 'readwrite');
  await Promise.all([tx.objectStore('songs').put(song), tx.objectStore('summaries').put(summarize(song)), tx.done]);
}

/**
 * Saves a song the Studio has open, unless it was deleted meanwhile (in another tab): a late save
 * must not bring a deleted song back without its audio. Returns false then.
 */
export async function saveSongUnlessDeleted(song: Song): Promise<boolean> {
  const d = await db();
  const tx = d.transaction(['songs', 'summaries'], 'readwrite');
  const songs = tx.objectStore('songs');
  if ((await songs.count(song.id)) === 0) {
    await tx.done;
    return false;
  }
  await Promise.all([songs.put(song), tx.objectStore('summaries').put(summarize(song)), tx.done]);
  return true;
}

export async function getSong(id: string): Promise<Song | undefined> {
  return prepared(await (await db()).get('songs', id));
}

/** A song as read from the store, made ready for use (note ids, damaged sheet, guitar and hands video data). */
function prepared<T extends Song>(song: T | undefined): T | undefined {
  if (song) {
    // an older import named after a web address's file name ("%5BLive%5D%20Song" → "[Live] Song")
    if (typeof song.title === 'string') song.title = decodePercents(song.title);
    bumpNoteIds(song.base);
    for (const a of Object.values(song.arrangements)) bumpNoteIds(a.notes);
    // damaged sheet-edit data (grid lock, pins) is dropped: the sheet is then generated as before
    sanitizeSheetData(song);
    // a damaged guitar part is repaired or dropped (the piano part never depends on it)
    sanitizeGuitar(song);
    // a damaged hands video entry is repaired or dropped (it never breaks an export)
    if ('handVideo' in song) {
      const hv = sanitizeHandVideo(song.handVideo);
      // the song's own recording as its video: only while the recording is kept
      if (hv && (hv.store === 'handcam' || song.hasAudio)) song.handVideo = hv;
      else delete song.handVideo;
    }
  }
  return song;
}

export async function listSummaries(): Promise<SongSummary[]> {
  const all = await (await db()).getAll('summaries');
  for (const x of all) if (typeof x.title === 'string') x.title = decodePercents(x.title);
  return all.sort((a, b) => (b.lastPlayedAt ?? b.updatedAt) - (a.lastPlayedAt ?? a.updatedAt));
}

export async function deleteSong(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['songs', 'summaries', 'audio', 'posteriors', 'handcam'], 'readwrite');
  await Promise.all([
    tx.objectStore('songs').delete(id),
    // the song's other version ("Analyze again")
    tx.objectStore('songs').delete(otherKey(id)),
    tx.objectStore('summaries').delete(id),
    tx.objectStore('audio').delete(id),
    tx.objectStore('audio').delete(guitarKey(id)),
    tx.objectStore('posteriors').delete(id),
    tx.objectStore('handcam').delete(id),
    tx.done,
  ]);
}

/** a full song's guitar on its own (the drums, bass and singing taken out) is kept beside the recording */
const guitarKey = (id: string) => `${id}:guitar`;

export async function saveGuitarTrack(id: string, blob: Blob): Promise<void> {
  await (await db()).put('audio', { blob, name: 'guitar.wav', type: blob.type }, guitarKey(id));
}
/** The guitar on its own, for songs imported as a full song (undefined: none was kept). */
export async function getGuitarTrack(id: string): Promise<Blob | undefined> {
  return (await (await db()).get('audio', guitarKey(id)))?.blob;
}

export async function saveAudio(id: string, blob: Blob, name: string): Promise<void> {
  await (await db()).put('audio', { blob, name, type: blob.type }, id);
}
export async function getAudio(id: string): Promise<Blob | undefined> {
  return (await (await db()).get('audio', id))?.blob;
}
/** The song's original recording with the file name and type it was stored with (decoding a large video needs them). */
export async function getAudioRecord(id: string): Promise<{ blob: Blob; name: string; type: string } | undefined> {
  return (await db()).get('audio', id);
}
/** Whether the song's original recording is still stored (without reading it). */
export async function hasStoredAudio(id: string): Promise<boolean> {
  return (await (await db()).getKey('audio', id)) !== undefined;
}
/** The song's hands video file: its original recording (imported from the video) or one added later. */
export async function getHandVideoBlob(song: Pick<Song, 'id' | 'handVideo'>): Promise<Blob | undefined> {
  const hv = song.handVideo;
  if (!hv) return undefined;
  if (hv.store === 'audio') return getAudio(song.id);
  return (await (await db()).get('handcam', song.id))?.blob;
}
export async function saveHandVideoBlob(songId: string, blob: Blob, name: string): Promise<void> {
  await (await db()).put('handcam', { blob, name, type: blob.type, size: blob.size, addedAt: Date.now() }, songId);
}
export async function deleteHandVideoBlob(songId: string): Promise<void> {
  await (await db()).delete('handcam', songId);
}
export async function savePosteriors(id: string, p: StoredPosteriors): Promise<void> {
  await (await db()).put('posteriors', p, id);
}
export async function getPosteriors(id: string): Promise<StoredPosteriors | undefined> {
  return (await db()).get('posteriors', id);
}

export async function saveMedia(item: MediaItem): Promise<void> {
  await (await db()).put('media', item);
}
export async function getMedia(id: string): Promise<MediaItem | undefined> {
  return (await db()).get('media', id);
}
export async function listMedia(): Promise<MediaItem[]> {
  return (await (await db()).getAll('media')).sort((a, b) => b.createdAt - a.createdAt);
}
export async function deleteMedia(id: string): Promise<void> {
  await (await db()).delete('media', id);
}

// ---------------------------------------------------------------- the other version of a song ("Analyze again")

/**
 * The key of a song's other version: after "Analyze again" the notes it replaced are kept, as a whole
 * Song record in the 'songs' store under this key (no summary: the library never lists it; an older
 * version of the app ignores it). Song ids never contain ':' (newId).
 */
export const otherKey = (id: string): string => `${id}:previous`;

/**
 * A song's other version. `role` 'older': the song now has the new analysis and this is the one it
 * replaced; 'newer': the user went back to the old notes and this is the new analysis.
 */
export type StoredOther = Song & { otherVersion: { role: 'older' | 'newer'; at: number } };

/**
 * Model posteriors belong to whichever of the song and its other version has `hasPosteriors` (at most
 * one of them): they are stored once, under the song's id, and never copied (they are large).
 */
export type ReanalysisOutcome = 'ok' | 'deleted' | 'quota';

const isQuotaError = (e: unknown) => {
  const x = e as { name?: string; message?: string } | null | undefined;
  return !!x && /quota/i.test(`${x.name ?? ''} ${x.message ?? ''}`);
};

/**
 * Saves the song a re-analysis produced (same id) in ONE transaction: the song as it is in storage now
 * becomes its other version (`keepOther`, the default; otherwise any other version is deleted), the
 * new song and its summary are written, and the new posteriors (Basic Pitch) replace the old ones,
 * which are deleted when nobody owns them any more. 'deleted': the song is no longer stored (deleted
 * while it was being analyzed), nothing is written. 'quota': the browser's storage is full, nothing
 * is written.
 */
export async function commitReanalysis(next: Song, posteriors: StoredPosteriors | undefined, opts: { keepOther?: boolean } = {}): Promise<ReanalysisOutcome> {
  const keepOther = opts.keepOther ?? true;
  const d = await db();
  const tx = d.transaction(['songs', 'summaries', 'posteriors'], 'readwrite');
  const settled = tx.done.then(
    () => null,
    (e: unknown) => e ?? tx.error,
  );
  const abort = () => {
    try {
      tx.abort();
    } catch {
      /* already finished */
    }
  };
  try {
    const songs = tx.objectStore('songs');
    const cur = await songs.get(next.id);
    if (!cur) {
      abort();
      await settled;
      return 'deleted';
    }
    const other: StoredOther | null = keepOther
      ? { ...cur, id: otherKey(next.id), hasPosteriors: posteriors ? false : cur.hasPosteriors, otherVersion: { role: 'older', at: Date.now() } }
      : null;
    const clean = { ...next } as Song & { otherVersion?: unknown };
    delete clean.otherVersion;
    const writes: Promise<unknown>[] = [other ? songs.put(other) : songs.delete(otherKey(next.id)), songs.put(clean), tx.objectStore('summaries').put(summarize(clean))];
    const post = tx.objectStore('posteriors');
    if (posteriors) writes.push(post.put(posteriors, next.id));
    else if (!clean.hasPosteriors && !other?.hasPosteriors) writes.push(post.delete(next.id));
    await Promise.all([...writes, tx.done]);
    return 'ok';
  } catch (err) {
    abort();
    const e = await settled;
    if (isQuotaError(err) || isQuotaError(e) || isQuotaError(tx.error)) return 'quota';
    throw err;
  }
}

/** The song's other version, if one is kept. */
export async function getOtherVersion(id: string): Promise<StoredOther | undefined> {
  return prepared((await (await db()).get('songs', otherKey(id))) as StoredOther | undefined);
}

export async function hasOtherVersion(id: string): Promise<boolean> {
  return (await (await db()).getKey('songs', otherKey(id))) !== undefined;
}

/**
 * Swaps the song's analysis with its other version's (in one transaction): the song gets the other
 * version's notes (edits included), and the other version becomes the song's current notes as they
 * are. Returns the song as it is now (undefined: either is missing).
 */
export async function swapWithOther(id: string, withAnalysisOf: (target: Song, from: Song) => Song): Promise<Song | undefined> {
  const d = await db();
  const tx = d.transaction(['songs', 'summaries'], 'readwrite');
  const songs = tx.objectStore('songs');
  const [cur, other] = await Promise.all([songs.get(id), songs.get(otherKey(id)) as Promise<StoredOther | undefined>]);
  if (!cur || !other?.otherVersion) {
    await tx.done;
    return undefined;
  }
  const now = Date.now();
  const nextCur = withAnalysisOf({ ...cur, updatedAt: now }, other) as Song & { otherVersion?: unknown };
  delete nextCur.otherVersion;
  const nextOther: StoredOther = { ...cur, id: otherKey(id), otherVersion: { role: other.otherVersion.role === 'older' ? 'newer' : 'older', at: now } };
  await Promise.all([songs.put(nextCur), songs.put(nextOther), tx.objectStore('summaries').put(summarize(nextCur)), tx.done]);
  return prepared(nextCur);
}

/** Deletes the song's other version (and the posteriors only it owned). */
export async function deleteOtherVersion(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['songs', 'posteriors'], 'readwrite');
  const songs = tx.objectStore('songs');
  const [cur, other] = await Promise.all([songs.get(id), songs.get(otherKey(id))]);
  const writes: Promise<unknown>[] = [songs.delete(otherKey(id))];
  if (other?.hasPosteriors && !cur?.hasPosteriors) writes.push(tx.objectStore('posteriors').delete(id));
  await Promise.all([...writes, tx.done]);
}

// ---------------------------------------------------------------- whole songs, for backups (backup.ts)

/** Everything stored of one song, except the model posteriors. */
export interface StoredSong {
  song: Song;
  other?: StoredOther;
  audio?: { blob: Blob; name: string; type: string };
  /** the guitar on its own (saveGuitarTrack) */
  guitarTrack?: { blob: Blob; name: string; type: string };
  hands?: StoredHandVideo;
}

export async function getStoredSong(id: string): Promise<StoredSong | undefined> {
  const d = await db();
  const tx = d.transaction(['songs', 'audio', 'handcam']);
  const songs = tx.objectStore('songs');
  const [song, other, audio, guitarTrack, hands] = await Promise.all([songs.get(id), songs.get(otherKey(id)) as Promise<StoredOther | undefined>, tx.objectStore('audio').get(id), tx.objectStore('audio').get(guitarKey(id)), tx.objectStore('handcam').get(id)]);
  await tx.done;
  return song && { song, ...(other ? { other } : {}), ...(audio ? { audio } : {}), ...(guitarTrack ? { guitarTrack } : {}), ...(hands ? { hands } : {}) };
}

/** Adds a song with all its parts, or nothing at all. False: a song with its id is already here (it is not touched). */
export async function addStoredSong(s: StoredSong): Promise<boolean> {
  const d = await db();
  const id = s.song.id;
  const tx = d.transaction(['songs', 'summaries', 'audio', 'handcam'], 'readwrite');
  const songs = tx.objectStore('songs');
  if ((await songs.count(id)) > 0) {
    await tx.done;
    return false;
  }
  const writes: Promise<unknown>[] = [songs.put(s.song), tx.objectStore('summaries').put(summarize(s.song))];
  if (s.other) writes.push(songs.put({ ...s.other, id: otherKey(id) }));
  if (s.audio) writes.push(tx.objectStore('audio').put(s.audio, id));
  if (s.guitarTrack) writes.push(tx.objectStore('audio').put(s.guitarTrack, guitarKey(id)));
  if (s.hands) writes.push(tx.objectStore('handcam').put(s.hands, id));
  await Promise.all([...writes, tx.done]);
  return true;
}

/** Bytes of all stored recordings and hands videos. */
export async function recordingBytes(): Promise<number> {
  const d = await db();
  let n = 0;
  for (const store of ['audio', 'handcam'] as const)
    for (let c = await d.transaction(store).store.openCursor(); c; c = await c.continue()) n += c.value.blob.size;
  return n;
}

export async function savePending(p: PendingImport): Promise<void> {
  await (await db()).put('pending', p);
}
export async function getPending(id: string): Promise<PendingImport | undefined> {
  return (await (await db()).get('pending', id)) as PendingImport | undefined;
}
export async function listPending(): Promise<PendingImport[]> {
  const all = await (await db()).getAll('pending');
  return all.filter((r): r is PendingImport => !isPage(r)).sort((a, b) => b.startedAt - a.startedAt);
}

const PAGE = ':page:';
const isPage = (r: PendingImport | PendingPage): r is PendingPage => r.id.includes(PAGE);
/** the keys of an import's pages (a function: no IDBKeyRange where there is no IndexedDB) */
const pageKeys = (id: string) => IDBKeyRange.bound(`${id}${PAGE}`, `${id}${PAGE}\uffff`);

/** Keeps a page an unfinished import has read; not when the import's record is gone (it ended meanwhile). */
export async function savePendingPage(id: string, index: number, page: ReadPage): Promise<void> {
  const tx = (await db()).transaction('pending', 'readwrite');
  if ((await tx.store.count(id)) > 0) await tx.store.put({ id: `${id}${PAGE}${index}`, index, page });
  await tx.done;
}
/** The pages an unfinished import has read, by their index. */
export async function pendingPages(id: string): Promise<Map<number, ReadPage>> {
  const all = (await (await db()).getAll('pending', pageKeys(id))) as PendingPage[];
  return new Map(all.map((p) => [p.index, p.page]));
}
/**
 * `startedAt`: delete the record only if it is still the one written then (an import resumed under
 * the same id has rewritten it, and the cleanup of an earlier run must not delete the newer one).
 */
export async function deletePending(id: string, startedAt?: number): Promise<void> {
  const d = await db();
  const tx = d.transaction('pending', 'readwrite');
  const cur = startedAt === undefined ? undefined : ((await tx.store.get(id)) as PendingImport | undefined);
  if (startedAt === undefined || cur?.startedAt === startedAt) await Promise.all([tx.store.delete(id), tx.store.delete(pageKeys(id))]);
  await tx.done;
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (!navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}

export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
