/**
 * Studio state: the open song, the selected difficulty, and an undoable edit history for
 * the current arrangement. Playback time is intentionally NOT stored here (it is read from
 * the audio clock every frame) so playback never triggers React re-renders.
 */
import { create } from 'zustand';
import type { Arrangement, Difficulty, Hand, Note, Song } from '../lib/music/types';
import { getSong, saveSongUnlessDeleted } from '../lib/storage/db';
import { useSettings } from './settingsStore';
import { makeThumbnail, refreshWrittenLevels, resetLevel as resetLevelOf, type ResetResult } from '../lib/songs';
import { newNoteId, sortNotes } from '../lib/music/cleanup';
import { quantizeNotes } from '../lib/music/quantize';
import { rebaseSheet } from '../lib/sheet/rebase';

const HISTORY_LIMIT = 200;

/**
 * The song fields an edit can touch; undo entries are references to them (edits make new
 * objects), so one stack covers piano-roll edits, sheet edits and song-level changes together.
 */
export type HistorySnap = Pick<Song, 'arrangements' | 'base' | 'basePedal' | 'tempo' | 'duration' | 'key' | 'sheet' | 'autoPedal' | 'noteLength' | 'pianoCover' | 'coverStyle' | 'notesAsPlayed' | 'thumbnail' | 'guitar'>;

const SNAP_KEYS: (keyof HistorySnap)[] = ['arrangements', 'base', 'basePedal', 'tempo', 'duration', 'key', 'sheet', 'autoPedal', 'noteLength', 'pianoCover', 'coverStyle', 'notesAsPlayed', 'thumbnail', 'guitar'];

const snapOf = (s: Song): HistorySnap => ({
  arrangements: s.arrangements,
  base: s.base,
  basePedal: s.basePedal,
  tempo: s.tempo,
  duration: s.duration,
  key: s.key,
  sheet: s.sheet,
  autoPedal: s.autoPedal,
  noteLength: s.noteLength,
  pianoCover: s.pianoCover,
  coverStyle: s.coverStyle,
  notesAsPlayed: s.notesAsPlayed,
  thumbnail: s.thumbnail,
  guitar: s.guitar,
});

/** The song with its sheet start moved earlier when a note now starts before it (lib/sheet/rebase.ts). */
function rebased(song: Song): Song {
  const r = song.sheet ? rebaseSheet(song) : null;
  return r ? { ...song, ...r } : song;
}

/** A song with a history entry put back (an absent sheet is removed, not set to undefined). */
function withSnap(song: Song, snap: HistorySnap): Song {
  const out: Song = { ...song, ...snap, updatedAt: Date.now() };
  if (!snap.sheet) delete out.sheet;
  if (snap.autoPedal === undefined) delete out.autoPedal;
  if (snap.noteLength === undefined) delete out.noteLength;
  if (snap.pianoCover === undefined) delete out.pianoCover;
  if (snap.coverStyle === undefined) delete out.coverStyle;
  if (snap.notesAsPlayed === undefined) delete out.notesAsPlayed;
  if (snap.thumbnail === undefined) delete out.thumbnail;
  if (snap.guitar === undefined) delete out.guitar;
  return out;
}

interface StudioState {
  song: Song | null;
  loading: boolean;
  error: string | null;
  difficulty: Difficulty;
  editMode: boolean;
  selection: Set<number>;
  /** A selected marking on the sheet (lib/sheet/marks.ts MarkRef id); selecting notes clears it. */
  markSel: string | null;
  past: HistorySnap[];
  future: HistorySnap[];
  saving: boolean;
  lastSavedAt: number | null;
  open: (id: string) => Promise<void>;
  openSong: (song: Song) => void;
  close: () => void;
  setDifficulty: (d: Difficulty) => void;
  setEditMode: (on: boolean) => void;
  select: (ids: number[], additive?: boolean) => void;
  clearSelection: () => void;
  selectMark: (id: string | null) => void;
  /** apply an edit to the current arrangement's notes (undoable) */
  edit: (fn: (notes: Note[]) => Note[], opts?: { coalesceKey?: string }) => void;
  /** apply an edit to the current arrangement as a whole: notes, pedal (undoable) */
  editArr: (fn: (a: Arrangement) => Arrangement, opts?: { coalesceKey?: string }) => void;
  /** apply a song-level edit: any of the history fields (undoable, one step) */
  /** `coalesceMs`: how long after the last edit with the same key this one joins its undo step (800 ms). */
  editSong: (fn: (s: Song) => Partial<HistorySnap>, opts?: { coalesceKey?: string; coalesceMs?: number }) => void;
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  setHandSelected: (hand: Hand | 'toggle') => void;
  quantizeSelected: (subdivision: number) => void;
  transposeSelected: (semitones: number) => void;
  addNote: (n: Omit<Note, 'id'>) => number;
  /**
   * "Reset {Level} to detected notes": the level built again from the detected notes, as one undo step
   * (nothing happens when it already is). `token`: that undo entry (null: nothing changed), so the
   * toast's Undo can tell whether it is still the last step.
   */
  resetLevel: (d: Difficulty) => (ResetResult & { token: HistorySnap | null }) | null;
  updateSong: (patch: Partial<Song>) => void;
  /**
   * The song replaced as a whole (Re-detect), history cleared. `ifTranscription`: only if the open
   * song still has this analysis (a run that took a while is dropped when the notes were switched or
   * analyzed again meanwhile). Returns whether it was replaced.
   */
  replaceSong: (song: Song, opts?: { ifTranscription?: Song['transcription'] }) => boolean;
  /**
   * The song after "Analyze again" (already saved): shown at once if it is the open song (also when
   * the Studio page was left: the store keeps the song), with the history cleared and no save.
   */
  applyReanalysis: (song: Song) => void;
  /** the "Analyze again" dialog is open (the Notes tab, a toast or ?analyze=1 opens it) */
  analyzeOpen: boolean;
  setAnalyzeOpen: (open: boolean) => void;
}

let saveTimer: number | null = null;
/** The song waiting to be saved (captured when the save was scheduled: a song switch can't drop it). */
let pendingSave: Song | null = null;
let lastCoalesce: { key: string; at: number } | null = null;
let saveNow: () => void = () => {};
/** the saves being written (settleStudioSave waits for them) */
const inflight = new Set<Promise<void>>();

/** Saves a scheduled edit right away (the page is being hidden or closed, or another song opens). */
export function flushSave(): void {
  saveNow();
}

/** Saves a scheduled edit now and waits until every save of the Studio has been written. */
export async function settleStudioSave(): Promise<void> {
  saveNow();
  while (inflight.size) await Promise.all([...inflight]);
}

/** Drops a scheduled save of song `id` (its stored version was just replaced, or it was deleted). */
export function dropPendingSave(id: string) {
  if (pendingSave?.id !== id) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  pendingSave = null;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => flushSave());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
}

function arrangement(s: StudioState): Arrangement | null {
  return s.song ? s.song.arrangements[s.difficulty] : null;
}

export const useStudio = create<StudioState>((set, get) => {
  const write = (song: Song) => {
    const p = (async () => {
      set({ saving: true });
      try {
        // a written song's library picture shows what has been written so far
        if (song.source.written) {
          const thumb = makeThumbnail(song.arrangements.hard.notes, song.duration);
          song = { ...song, thumbnail: thumb };
          if (!thumb) delete song.thumbnail;
        }
        if (await saveSongUnlessDeleted(song)) set({ lastSavedAt: Date.now() });
        else if (get().song?.id === song.id) set({ error: 'This song was deleted (maybe in another tab), so your change wasn’t saved.' });
      } catch (err) {
        set({ error: `Could not save: ${err instanceof Error ? err.message : String(err)}` });
      } finally {
        set({ saving: false });
      }
    })();
    inflight.add(p);
    void p.finally(() => inflight.delete(p));
    return p;
  };
  saveNow = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    const song = pendingSave;
    pendingSave = null;
    if (song) void write(song);
  };
  const scheduleSave = () => {
    const song = get().song;
    if (!song) return;
    // an edit of another song still waiting: save it now
    if (pendingSave && pendingSave.id !== song.id) saveNow();
    pendingSave = song;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, 600);
  };

  /** Puts the song with `patch` applied on screen, pushing the previous fields as an undo entry. */
  const commitSong = (patch: Partial<HistorySnap>, coalesceKey?: string, coalesceMs = 800) => {
    const s = get();
    if (!s.song) return;
    const now = Date.now();
    const coalesce = coalesceKey && lastCoalesce?.key === coalesceKey && now - lastCoalesce.at < coalesceMs;
    lastCoalesce = coalesceKey ? { key: coalesceKey, at: now } : null;
    set({
      song: rebased({ ...s.song, ...patch, updatedAt: now }),
      past: coalesce ? s.past : [...s.past, snapOf(s.song)].slice(-HISTORY_LIMIT),
      future: [],
    });
    scheduleSave();
  };
  /**
   * A written song shown on Easy or Medium: those levels follow Hard as written (songs.ts
   * refreshWrittenLevels). Not an undo step: the history is empty after a level switch or opening.
   */
  const refreshWritten = () => {
    const s = get();
    if (!s.song || s.difficulty === 'hard') return;
    const next = refreshWrittenLevels(s.song);
    if (!next) return;
    set({ song: rebased(next), selection: new Set(), markSel: null });
    scheduleSave();
  };
  const commit = (next: Arrangement, coalesceKey?: string) => {
    const s = get();
    if (!s.song) return;
    commitSong({ arrangements: { ...s.song.arrangements, [s.difficulty]: next } }, coalesceKey);
  };

  return {
    song: null,
    loading: false,
    error: null,
    difficulty: useSettings.getState().defaultDifficulty,
    editMode: false,
    selection: new Set(),
    markSel: null,
    past: [],
    future: [],
    saving: false,
    lastSavedAt: null,
    analyzeOpen: false,
    setAnalyzeOpen: (open) => set({ analyzeOpen: open }),
    open: async (id) => {
      if (get().song?.id === id) return;
      flushSave();
      set({ loading: true, error: null, analyzeOpen: false });
      try {
        const song = await getSong(id);
        if (!song) throw new Error('Song not found. It may have been deleted.');
        song.lastPlayedAt = Date.now();
        void saveSongUnlessDeleted(song).catch((e: unknown) => console.warn('could not save the play time', e));
        set({ song: rebased(song), loading: false, past: [], future: [], selection: new Set(), markSel: null, editMode: false });
        refreshWritten();
      } catch (err) {
        set({ loading: false, error: err instanceof Error ? err.message : String(err) });
      }
    },
    openSong: (song) => set({ song: rebased(song), past: [], future: [], selection: new Set(), markSel: null, editMode: false, error: null }),
    close: () => set({ song: null, past: [], future: [], selection: new Set(), markSel: null, analyzeOpen: false }),
    setDifficulty: (d) => {
      set({ difficulty: d, past: [], future: [], selection: new Set(), markSel: null });
      refreshWritten();
    },
    setEditMode: (on) => set({ editMode: on, selection: on ? get().selection : new Set(), markSel: on ? get().markSel : null }),
    select: (ids, additive) => {
      const sel = additive ? new Set(get().selection) : new Set<number>();
      for (const id of ids) {
        if (additive && sel.has(id)) sel.delete(id);
        else sel.add(id);
      }
      set({ selection: sel, markSel: null });
    },
    clearSelection: () => set({ selection: new Set(), markSel: null }),
    selectMark: (id) => set({ markSel: id, ...(id ? { selection: new Set<number>() } : {}) }),
    edit: (fn, opts) => {
      const s = get();
      const arr = arrangement(s);
      if (!arr) return;
      const notes = sortNotes(fn(arr.notes.map((n) => ({ ...n }))));
      commit({ ...arr, notes, edited: true }, opts?.coalesceKey);
    },
    editArr: (fn, opts) => {
      const arr = arrangement(get());
      if (!arr) return;
      const next = fn(arr);
      if (next === arr) return;
      commit({ ...next, notes: sortNotes(next.notes), edited: true }, opts?.coalesceKey);
    },
    editSong: (fn, opts) => {
      const s = get();
      if (!s.song) return;
      commitSong(fn(s.song), opts?.coalesceKey, opts?.coalesceMs);
    },
    undo: () => {
      const s = get();
      if (!s.past.length || !s.song) return;
      const prev = s.past[s.past.length - 1];
      lastCoalesce = null;
      set({ song: withSnap(s.song, prev), past: s.past.slice(0, -1), future: [snapOf(s.song), ...s.future] });
      scheduleSave();
    },
    redo: () => {
      const s = get();
      if (!s.future.length || !s.song) return;
      const next = s.future[0];
      lastCoalesce = null;
      set({ song: withSnap(s.song, next), past: [...s.past, snapOf(s.song)], future: s.future.slice(1) });
      scheduleSave();
    },
    deleteSelected: () => {
      const sel = get().selection;
      if (!sel.size) return;
      get().edit((notes) => notes.filter((n) => !sel.has(n.id)));
      set({ selection: new Set() });
    },
    setHandSelected: (hand) => {
      const sel = get().selection;
      if (!sel.size) return;
      get().edit((notes) =>
        notes.map((n) => (sel.has(n.id) ? { ...n, hand: hand === 'toggle' ? (n.hand === 'L' ? 'R' : 'L') : hand } : n)),
      );
    },
    quantizeSelected: (subdivision) => {
      const s = get();
      if (!s.song) return;
      const sel = s.selection;
      const tempo = s.song.tempo;
      get().edit((notes) => {
        const target = sel.size ? notes.filter((n) => sel.has(n.id)) : notes;
        const q = new Map(quantizeNotes(target, tempo, { subdivision, strength: 1, quantizeDurations: true }).map((n) => [n.id, n]));
        return notes.map((n) => q.get(n.id) ?? n);
      });
    },
    transposeSelected: (semi) => {
      const sel = get().selection;
      if (!sel.size) return;
      get().edit(
        (notes) => notes.map((n) => (sel.has(n.id) ? { ...n, midi: Math.max(21, Math.min(108, n.midi + semi)) } : n)),
        { coalesceKey: 'transpose' },
      );
    },
    addNote: (n) => {
      const id = newNoteId();
      get().edit((notes) => [...notes, { ...n, id }]);
      set({ selection: new Set([id]) });
      return id;
    },
    resetLevel: (d) => {
      const s = get();
      if (!s.song) return null;
      const r = resetLevelOf(s.song, d);
      if (!r.changed) return { ...r, token: null };
      commitSong({ arrangements: r.song.arrangements });
      const after = get();
      if (d === after.difficulty) set({ selection: new Set(), markSel: null });
      return { ...r, token: after.past[after.past.length - 1] ?? null };
    },
    updateSong: (patch) => {
      const s = get();
      if (!s.song) return;
      // a change to what undo restores, made outside the history: older entries would undo it
      // too (on every level), so they go (undoable changes use edit / editArr / editSong)
      const history = SNAP_KEYS.some((k) => k in patch) ? { past: [], future: [] } : {};
      set({ song: rebased({ ...s.song, ...patch, updatedAt: Date.now() }), ...history });
      scheduleSave();
    },
    replaceSong: (song, opts) => {
      if (opts?.ifTranscription) {
        const cur = get().song;
        if (!cur || cur.id !== song.id || cur.transcription !== opts.ifTranscription) return false;
      }
      set({ song: rebased(song), past: [], future: [], selection: new Set(), markSel: null });
      scheduleSave();
      return true;
    },
    applyReanalysis: (song) => {
      if (get().song?.id !== song.id) return;
      // an edit scheduled before the re-analysis saved would write the old notes over it
      dropPendingSave(song.id);
      lastCoalesce = null;
      set({ song: rebased(song), past: [], future: [], selection: new Set(), markSel: null, editMode: false });
    },
  };
});

export const currentArrangement = (s: StudioState): Arrangement | null => arrangement(s);
