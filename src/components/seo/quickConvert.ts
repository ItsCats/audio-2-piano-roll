/**
 * The converter on the pages written for search (QuickTool.tsx): takes the files dropped there, whatever they
 * are, and runs the app's normal import (state/importStore) with the page's few choices. The user's choices on
 * the Import page are neither used up nor changed. The song is saved to the library like any import.
 */
import { useImport } from '../../state/importStore';
import type { PianoModelId } from '../../lib/pianoSpecialist';
import type { ImportTempo } from '../../lib/score';
import type { QuickToolKind } from '../../seo/types';
import { homrReaderSupport, MAX_PAGES } from '../../lib/omr/homr/support';
import { classifyFile } from '../../lib/transcription/decode';
import { titleFromFileName } from '../../lib/songs';
import { isImageFile, isPdfFile } from '../import/SheetMusicTab';

export interface QuickChoices {
  /** what the recording is: a piano on its own, or a song with singing or a band */
  music: 'piano' | 'song';
  /** the piano solo model (music 'piano') */
  model: Extract<PianoModelId, 'normal' | 'high'>;
  /** the guitar pages: a guitar on its own, or in a full song */
  guitar: 'guitar' | 'mix';
  /** TUNING_PRESETS id */
  tuning: string;
}

export type FileRoute = 'pdf' | 'photos' | 'notes' | 'audio' | 'guitar';

/** Which import a set of files goes to. */
export function routeFiles(files: File[], tool: QuickToolKind): FileRoute {
  if (files.some(isPdfFile)) return 'pdf';
  if (files.some(isImageFile)) return 'photos';
  const kind = classifyFile(files[0]);
  if (kind === 'midi' || kind === 'score' || kind === 'unsupported') return 'notes';
  return tool === 'tab' ? 'guitar' : 'audio';
}

/** An import is running (from this page or another). */
export const importRunning = (): boolean => {
  const j = useImport.getState().job;
  return !!j && j.stage !== 'done' && j.stage !== 'error';
};

/**
 * Starts the import; the song's id once saved, null when it failed or was cancelled (the store's job says why).
 * `note` gets a sentence worth showing (pages left out). Throws a plain message when the files can't be opened.
 */
export async function convertFiles(files: File[], tool: QuickToolKind, c: QuickChoices, note: (text: string) => void): Promise<string | null> {
  const store = useImport.getState();
  const route = routeFiles(files, tool);
  if (route === 'pdf' || route === 'photos') {
    const support = homrReaderSupport();
    if (!support.available) throw new Error(support.reason ?? 'The sheet-music reader can’t run in this browser.');
    const omr = await import('../../lib/omr');
    const max = MAX_PAGES;
    if (route === 'pdf') {
      const file = files.find(isPdfFile)!;
      const doc = await omr.openPdf(new Uint8Array(await file.arrayBuffer()));
      let tempo: ImportTempo | undefined;
      let count: number;
      try {
        count = doc.numPages;
        const t = await doc.tempo(1).catch(() => null);
        if (t) tempo = { bpm: t.bpm, unit: t.unit, from: 'page', text: t.text, ...(t.guess ? { guess: true } : {}) };
      } finally {
        void doc.close();
      }
      if (count > max) note(`This PDF has ${count} pages. The first ${max} are read here; you can pick other pages on the Import page.`);
      return store.importSheet({ kind: 'pdf', file, fileName: file.name, pages: Array.from({ length: Math.min(count, max) }, (_, i) => i + 1) }, tempo ? { tempo } : {});
    }
    const images = files.filter(isImageFile);
    if (images.length > max) note(`Only the first ${max} photos are read at once.`);
    const photos = [];
    for (const f of images.slice(0, max)) {
      try {
        const { image, quad } = await omr.loadPhoto(f);
        photos.push({ blob: f as Blob, name: f.name, size: { w: image.w, h: image.h }, quad: quad ?? null });
      } catch {
        throw new Error(`“${f.name}” could not be opened as a photo. Please use a JPEG or PNG picture.`);
      }
    }
    return store.importSheet({ kind: 'photo', photos, fileName: images[0].name, title: titleFromFileName(images[0].name) });
  }
  const file = files[0];
  if (route === 'guitar')
    return store.importGuitar(file, {
      title: titleFromFileName(file.name),
      source: { kind: 'audio', fileName: file.name, mimeType: file.type, fileSize: file.size },
      fileName: file.name,
      input: c.guitar,
      slot: 'normal',
      tuning: c.tuning,
      capo: 0,
    });
  if (route === 'notes') return store.importFile(file);
  // Solo piano: the piano itself, nothing removed first; a song: the app's own defaults for Full song
  return c.music === 'piano' ? store.importFile(file, { presetId: 'piano', pianoModel: c.model, separate: false }) : store.importFile(file, { presetId: 'mix' });
}
