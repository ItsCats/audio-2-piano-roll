import { DOWNLOAD_URL_LIFETIME_MS, saveBlobAs } from '../saveBlob';
import { countExport } from '../countUse';
import { decodePercents } from '../fileNames';
import { sanitizeSheetData } from '../sheet/sanitize';
import { sanitizeGuitar } from '../guitar/sanitize';
import type { Difficulty, Song } from '../music/types';
import { exportMidi } from '../music/midi';
import { tempoQpm } from '../music/beats';
import { renderOfflineChunks } from '../audio/offlineRender';
import { WavWriter } from '../audio/wav';
import type { AudioSettings } from '../audio/types';
import { saveSong, newId } from '../storage/db';
import { bumpNoteIds } from '../music/cleanup';

/** A file name that saves everywhere (iPhone Files included): no path or escape characters. */
export function safeFileName(s: string): string {
  return decodePercents(s).replace(/[\\/:*?"<>|%#\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).trim() || 'piano2vision';
}

export { DOWNLOAD_URL_LIFETIME_MS };

/** Saves a file: a download, or on iPhone / iPad the Share sheet (lib/saveBlob.ts). */
export function downloadBlob(blob: Blob, name: string): void {
  saveBlobAs(blob, name);
}

export async function downloadMidi(song: Song, difficulty: Difficulty): Promise<void> {
  const arr = song.arrangements[difficulty];
  // key, time and tempo changes placed on the sheet go in as meta events (songs without: unchanged)
  const meta = song.sheet ? (await import('../sheet/midiMeta')).sheetMidiMeta(song, difficulty) : undefined;
  // the file's tempo in quarters per minute (older MIDI-file songs stored the file's as bpm)
  const tempo = { ...song.tempo, qpm: tempoQpm(song.tempo, song.transcription?.method === 'midi-file') };
  const bytes = exportMidi(arr.notes, arr.pedal, tempo, song.title, meta);
  downloadBlob(new Blob([bytes as BlobPart], { type: 'audio/midi' }), `${safeFileName(song.title)} (${difficulty}).mid`);
  countExport('midi');
}

/** MusicXML of the arrangement (opens in MuseScore, Sibelius, Finale…). */
export async function downloadMusicXml(song: Song, difficulty: Difficulty): Promise<void> {
  const { songMusicXml } = await import('../sheet');
  const xml = songMusicXml(song, difficulty);
  downloadBlob(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${safeFileName(song.title)} (${difficulty}).musicxml`);
  countExport('musicxml');
}

export async function renderWav(
  song: Song,
  difficulty: Difficulty,
  settings: AudioSettings,
  opts: { start?: number; end?: number; rate?: number; onProgress?: (f: number) => void; signal?: AbortSignal } = {},
): Promise<Blob> {
  const arr = song.arrangements[difficulty];
  const sr = 44100;
  const wav = new WavWriter(sr);
  await renderOfflineChunks(
    {
      notes: arr.notes,
      pedal: arr.pedal,
      settings,
      start: opts.start ?? 0,
      end: opts.end ?? song.duration,
      rate: opts.rate ?? 1,
      sampleRate: sr,
      fadeOut: 1.5,
      onProgress: opts.onProgress,
      signal: opts.signal,
    },
    (buf, from, to) => wav.append(buf, from, to),
  );
  return wav.finish();
}

/** Portable project file (notes, arrangements, tempo — not the original audio). */
export function exportProject(song: Song): void {
  // the format id predates the Piano2Vision name; kept so older project files still import
  const data = { format: 'pianovision-project', version: 1, exportedAt: new Date().toISOString(), song: { ...song, thumbnail: undefined, handVideo: undefined } }; // the video file isn't in the project file
  downloadBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${safeFileName(song.title)}.piano2vision.json`);
  countExport('project');
}

export async function importProject(file: File): Promise<Song> {
  if (file.size > 50 * 1024 * 1024) throw new Error('Project file is too large.');
  const data = JSON.parse(await file.text());
  if (data?.format !== 'pianovision-project' || !data.song?.arrangements) throw new Error('Not a Piano2Vision project file.');
  const song: Song = { ...data.song, id: newId(), hasAudio: false, hasPosteriors: false, updatedAt: Date.now() };
  // a hands video's file is never in a project file (older files may still name one)
  delete song.handVideo;
  for (const d of ['easy', 'medium', 'hard'] as const) {
    if (!Array.isArray(song.arrangements[d]?.notes)) throw new Error('Project file is missing arrangement data.');
    bumpNoteIds(song.arrangements[d].notes);
  }
  bumpNoteIds(song.base);
  sanitizeSheetData(song);
  sanitizeGuitar(song);
  await saveSong(song);
  return song;
}
