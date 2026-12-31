/**
 * The whole library as one file, and back (My Library → Back up). The file is an ordinary ZIP without compression under
 * its own ending: Safari on a Mac unpacks a downloaded .zip by itself, and the folder it leaves can't be picked again.
 *
 *   backup.json              { format, version, exportedAt, songs: [{ song, other?, recording?, hands? }] } (paths)
 *   songs/001 Title/song.json        the song as it is stored: notes, levels, edits, sheet, guitar part
 *   songs/001 Title/other.json       its other version, kept by "Analyze again"
 *   songs/001 Title/<recording>      the original audio or video, its guitar on its own, a hands video added later (all optional)
 *
 * Not in it: settings, backgrounds, share links' delete codes, and the note finder's raw output (large; "Analyze again"
 * makes it anew from the recording). Restoring only adds songs: one that is already here is never changed.
 */
import type { Song } from '../music/types';
import { sanitizeSheetData } from '../sheet/sanitize';
import { sanitizeGuitar } from '../guitar/sanitize';
import { bumpNoteIds } from '../music/cleanup';
import { safeName } from '../fileNames';
import { addStoredSong, getStoredSong, listSummaries, type StoredOther, type StoredSong } from './db';
import { crc32, readZip, writeZip, type ZipEntry, type ZipFile } from './zipStore';

export const BACKUP_FORMAT = 'piano2vision-library';
const MAX_JSON = 50 * 1024 * 1024;

interface FileRef {
  path: string;
  name: string;
  type: string;
}
interface Entry {
  song: string;
  other?: string;
  recording?: FileRef;
  guitar?: FileRef;
  hands?: FileRef & { addedAt: number };
}
interface Manifest {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  songs: Entry[];
}

export interface Progress {
  /** 0..1 */
  fraction: number;
}
interface RunOptions {
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
}

const stopIf = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
};
const jsonBlob = (x: unknown) => new Blob([JSON.stringify(x)], { type: 'application/json' });
/** "clip.final.mp4" → ".mp4" */
const ending = (name: string) => /\.[a-z0-9]{1,5}$/i.exec(name)?.[0].toLowerCase() ?? '';

export const backupFileName = (now = new Date()): string =>
  `Piano2Vision-backup-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.p2v`;

/** Every song in one file. `recordings`: with the original audio and video. */
export async function makeBackup(opts: RunOptions & { recordings: boolean; now?: Date }): Promise<{ file: Blob; songs: number }> {
  const files: ZipEntry[] = [];
  const songs: Entry[] = [];
  const list = await listSummaries();
  for (const { id } of list) {
    stopIf(opts.signal);
    const s = await getStoredSong(id);
    if (!s) continue; // deleted in another tab meanwhile
    const dir = `songs/${String(songs.length + 1).padStart(3, '0')} ${safeName(s.song.title)}`;
    const entry: Entry = { song: `${dir}/song.json` };
    const rec = opts.recordings ? s.audio : undefined;
    const hands = opts.recordings ? s.hands : undefined;
    const kept = (x: Song) => ({ ...x, hasPosteriors: false, hasAudio: !!rec });
    files.push({ name: entry.song, data: jsonBlob(kept(s.song)) });
    if (s.other) {
      entry.other = `${dir}/other.json`;
      files.push({ name: entry.other, data: jsonBlob(kept(s.other)) });
    }
    if (rec) {
      entry.recording = { path: `${dir}/recording${ending(rec.name)}`, name: rec.name, type: rec.type };
      files.push({ name: entry.recording.path, data: rec.blob });
    }
    const guitar = opts.recordings ? s.guitarTrack : undefined;
    if (guitar) {
      entry.guitar = { path: `${dir}/guitar only${ending(guitar.name)}`, name: guitar.name, type: guitar.type };
      files.push({ name: entry.guitar.path, data: guitar.blob });
    }
    if (hands) {
      entry.hands = { path: `${dir}/hands video${ending(hands.name)}`, name: hands.name, type: hands.type, addedAt: hands.addedAt };
      files.push({ name: entry.hands.path, data: hands.blob });
    }
    songs.push(entry);
  }
  const now = opts.now ?? new Date();
  const manifest: Manifest = { format: BACKUP_FORMAT, version: 1, exportedAt: now.toISOString(), songs };
  files.unshift({ name: 'backup.json', data: jsonBlob(manifest) });
  const total = files.reduce((n, f) => n + f.data.size, 0) || 1;
  let done = 0;
  const zip = await writeZip(files, {
    now,
    onBytes: (n) => {
      stopIf(opts.signal);
      opts.onProgress?.({ fraction: (done += n) / total });
    },
  });
  // (not application/zip: see above)
  return { file: new Blob([zip], { type: 'application/octet-stream' }), songs: songs.length };
}

export interface RestoreResult {
  added: number;
  /** already in the library: left as they are */
  here: number;
  /** damaged in the file */
  failed: number;
  /** the browser's storage is full: the rest was not added */
  full: boolean;
}

const str = (x: unknown): x is string => typeof x === 'string';

/** A song record from a file, checked like an imported project file. Throws when it can't be used. */
function checkedSong(x: unknown): Song {
  const s = x as Song;
  if (!s || typeof s !== 'object' || !str(s.id) || !/^[\w-]{1,80}$/.test(s.id) || !str(s.title) || !s.source || !s.tempo || !s.transcription || !Array.isArray(s.base)) throw new Error('invalid');
  for (const d of ['easy', 'medium', 'hard'] as const) {
    if (!Array.isArray(s.arrangements?.[d]?.notes)) throw new Error('invalid');
    bumpNoteIds(s.arrangements[d].notes);
  }
  bumpNoteIds(s.base);
  // only a picture that is in the file itself, never an address to load one from
  if (s.thumbnail !== undefined && !(str(s.thumbnail) && /^data:image\//.test(s.thumbnail))) delete s.thumbnail;
  s.hasPosteriors = false;
  sanitizeSheetData(s);
  sanitizeGuitar(s);
  return s;
}

/** Adds the songs of a backup that are not here yet. */
export async function restoreBackup(file: Blob, opts: RunOptions = {}): Promise<RestoreResult> {
  let files: Map<string, ZipFile>;
  let manifest: Manifest;
  const read = async (path: unknown, max = Infinity, onBytes?: (n: number) => void): Promise<Blob> => {
    const f = str(path) ? files.get(path) : undefined;
    if (!f || f.size > max) throw new Error('missing');
    const b = await f.open();
    if ((await crc32(b, onBytes)) !== f.crc) throw new Error('damaged');
    return b;
  };
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('This isn’t a Piano2Vision backup.');
  files = await readZip(file);
  try {
    manifest = JSON.parse(await (await read('backup.json', MAX_JSON)).text());
  } catch {
    throw new Error('This isn’t a Piano2Vision backup.');
  }
  if (manifest?.format !== BACKUP_FORMAT || !Array.isArray(manifest.songs)) throw new Error('This isn’t a Piano2Vision backup.');
  if (manifest.version !== 1) throw new Error('This backup is from a newer version of Piano2Vision. Reload the page, then try again.');

  const out: RestoreResult = { added: 0, here: 0, failed: 0, full: false };
  let done = 0;
  const step = (n: number) => {
    stopIf(opts.signal);
    opts.onProgress?.({ fraction: Math.min(1, (done += n) / file.size) });
  };
  for (const e of manifest.songs) {
    stopIf(opts.signal);
    try {
      const song = checkedSong(JSON.parse(await (await read(e?.song, MAX_JSON, step)).text()));
      const rec: StoredSong = { song };
      if (await getStoredSong(song.id)) {
        out.here++;
        continue;
      }
      if (e.other) {
        // (its id is the song's with an ending the check above doesn't allow)
        const o = JSON.parse(await (await read(e.other, MAX_JSON, step)).text()) as StoredOther;
        if (o?.otherVersion && (o.otherVersion.role === 'older' || o.otherVersion.role === 'newer')) rec.other = { ...(checkedSong({ ...o, id: song.id }) as StoredOther), otherVersion: o.otherVersion };
      }
      const media = async (r: FileRef) => ({ blob: (await read(r.path, Infinity, step)).slice(0, undefined, str(r.type) ? r.type : ''), name: str(r.name) ? r.name : 'recording', type: str(r.type) ? r.type : '' });
      if (e.recording) rec.audio = await media(e.recording);
      if (e.guitar) rec.guitarTrack = await media(e.guitar);
      if (e.hands) {
        const h = await media(e.hands);
        rec.hands = { ...h, size: h.blob.size, addedAt: Number(e.hands.addedAt) || Date.now() };
      }
      song.hasAudio = !!rec.audio;
      if (rec.other) rec.other.hasAudio = !!rec.audio;
      if (!rec.hands && song.handVideo?.store === 'handcam') delete song.handVideo;
      if (await addStoredSong(rec)) out.added++;
      else out.here++;
    } catch (err) {
      const x = err as Error;
      if (x?.name === 'AbortError' && opts.signal?.aborted) throw err;
      if (/quota/i.test(`${x?.name} ${x?.message}`)) return { ...out, full: true };
      out.failed++;
    }
  }
  return out;
}
