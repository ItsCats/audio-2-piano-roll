/**
 * The Guitar view's choices: whether the Studio shows it (songs with a guitar part only), string order,
 * the look, what plays, the guitar beside the tab and the scroll speed, remembered on this device under their own localStorage key
 * (the settings key 'pianovision-settings' is untouched). The selected note is not remembered.
 */
import { create } from 'zustand';

const KEY = 'piano2vision-guitar';

/** 'neck': the tilted 3D neck with a slim tab (neckView.ts); 'tab': the big printed-style tab (cleanTab.ts). */
export type GuitarLook = 'neck' | 'tab';
/**
 * What the Guitar view plays, for a song with its recording: the recording, the real guitar taken out of it (songs imported
 * as a full song; without it: the recording), the tab's notes with the guitar sound, or those over the recording.
 */
export type GuitarSource = 'original' | 'track' | 'guitar' | 'both';

export interface GuitarPrefs {
  /** the Guitar view is shown (for songs that have a guitar part) */
  view: boolean;
  /** low E on top (default: high e on top, as in tab) */
  lowOnTop: boolean;
  /** the guitar beside the tab (stored as `coach`: its old name, kept so the saved choice carries over) */
  coach: boolean;
  /** scroll speed factor, 0.6..1.8 */
  zoom: number;
  /** playback volume in the Guitar view, 0..1 */
  volume: number;
  look: GuitarLook;
  source: GuitarSource;
  /** the guitar sound takes on the tone of the recording's guitar */
  matchTone: boolean;
}

export const DEFAULT_GUITAR_PREFS: GuitarPrefs = { view: true, lowOnTop: false, coach: true, zoom: 1, volume: 0.8, look: 'neck', source: 'original', matchTone: true };

export function parseGuitarPrefs(raw: string | null): GuitarPrefs {
  try {
    const p = raw ? (JSON.parse(raw) as Partial<GuitarPrefs>) : {};
    const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
    return {
      view: typeof p.view === 'boolean' ? p.view : DEFAULT_GUITAR_PREFS.view,
      lowOnTop: p.lowOnTop === true,
      coach: typeof p.coach === 'boolean' ? p.coach : DEFAULT_GUITAR_PREFS.coach,
      zoom: num(p.zoom, 0.6, 1.8, 1),
      volume: num(p.volume, 0, 1, DEFAULT_GUITAR_PREFS.volume),
      look: p.look === 'tab' ? 'tab' : 'neck',
      source: p.source === 'guitar' || p.source === 'both' || p.source === 'track' ? p.source : 'original',
      matchTone: p.matchTone !== false,
    };
  } catch {
    return { ...DEFAULT_GUITAR_PREFS };
  }
}

function load(): GuitarPrefs {
  try {
    return parseGuitarPrefs(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_GUITAR_PREFS };
  }
}

interface GuitarUi extends GuitarPrefs {
  /** id of the guitar note picked for fixing (null: none) */
  selected: number | null;
  /** the open song has its guitar on its own (its id; not remembered) */
  trackOf: string | null;
  /** a song just imported as guitar: its first open shows the Guitar view (not remembered) */
  openOnce: string | null;
  set: (patch: Partial<GuitarPrefs>) => void;
  select: (id: number | null) => void;
  setTrackOf: (songId: string | null) => void;
  markOpenOnce: (songId: string) => void;
  consumeOpenOnce: () => void;
}

export const useGuitarUi = create<GuitarUi>((set, get) => ({
  ...load(),
  selected: null,
  openOnce: null,
  trackOf: null,
  setTrackOf: (songId) => set({ trackOf: songId }),
  markOpenOnce: (songId) => set({ openOnce: songId }),
  consumeOpenOnce: () => set({ openOnce: null }),
  set: (patch) => {
    set(patch);
    const { view, lowOnTop, coach, zoom, volume, look, source, matchTone } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ view, lowOnTop, coach, zoom, volume, look, source, matchTone }));
    } catch {
      /* private mode / storage full: not remembered */
    }
  },
  select: (id) => set({ selected: id }),
}));
