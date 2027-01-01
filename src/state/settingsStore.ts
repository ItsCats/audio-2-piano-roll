import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_VISUAL, type VisualSettings } from '../lib/render/settings';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from '../lib/audio/types';
import type { Difficulty, ExtractionParams } from '../lib/music/types';
import { EXTRACTION_PRESETS } from '../lib/transcription/pipeline';
import type { ExportSettings } from '../lib/export/types';
import { DEFAULT_EXPORT } from '../lib/export/types';
import { setSheetDisplay } from '../lib/sheet/display';

export interface PracticeSettings {
  countIn: boolean;
  metronome: boolean;
  metronomeVolume: number;
  waitMode: boolean;
  timingWindowMs: number;
}

/** Sheet music view and PDF options (added later: old saved settings get these defaults). */
export interface SheetSettings {
  view: 'roll' | 'sheet';
  /** null = automatic (100% on desktop, 75% on phones). */
  zoom: number | null;
  paper: 'auto' | 'a4' | 'letter';
  follow: boolean;
  /** Dynamics (p, mf, f …) read from how loud the notes are (display only; lib/sheet/autoDynamics.ts). */
  dynamics: boolean;
  /** Chord symbols above the staff. */
  chords: boolean;
  /** The pedal used for playback written as pedal marks. */
  pedal: boolean;
  /** Write mode on a computer: the piano strip under the sheet ("Piano" in the Write tools). */
  writePiano: boolean;
  /** Write mode: a plugged-in MIDI keyboard writes notes (Web MIDI is only asked for once this is on). */
  midiWrite: boolean;
  /** MIDI keyboard: each key's hand from the split point (else the writing hand). */
  midiAutoHand: boolean;
  /** MIDI keyboard, Auto hand: keys below this MIDI number write with the left hand. */
  midiSplit: number;
  /** MIDI keyboard: the Studio's piano sounds the keys (off when the keyboard makes its own sound). */
  midiSound: boolean;
}

export const DEFAULT_SHEET: SheetSettings = {
  view: 'roll',
  zoom: null,
  paper: 'auto',
  follow: true,
  dynamics: true,
  chords: false,
  pedal: false,
  writePiano: true,
  midiWrite: false,
  midiAutoHand: false,
  midiSplit: 60,
  midiSound: true,
};

export interface SavedExportPreset {
  id: string;
  name: string;
  settings: ExportSettings;
}

interface SettingsState {
  visual: VisualSettings;
  audio: AudioSettings;
  practice: PracticeSettings;
  defaultDifficulty: Difficulty;
  detectionPreset: keyof typeof EXTRACTION_PRESETS | 'custom';
  customDetection: ExtractionParams;
  backendUrl: string;
  exportSettings: ExportSettings;
  exportPresets: SavedExportPreset[];
  reducedMotion: boolean;
  sheet: SheetSettings;
  setSheet: (patch: Partial<SheetSettings>) => void;
  setVisual: (patch: Partial<VisualSettings>) => void;
  replaceVisual: (v: VisualSettings) => void;
  setLabels: (patch: Partial<VisualSettings['labels']>) => void;
  setBackground: (patch: Partial<VisualSettings['background']>) => void;
  setDecal: (patch: Partial<VisualSettings['decal']>) => void;
  setEffects: (patch: Partial<VisualSettings['effects']>) => void;
  setAudio: (patch: Partial<AudioSettings>) => void;
  setPractice: (patch: Partial<PracticeSettings>) => void;
  set: (patch: Partial<Omit<SettingsState, 'set'>>) => void;
  setExport: (patch: Partial<ExportSettings>) => void;
  resetVisual: () => void;
  resetAudio: () => void;
}

/**
 * Saved settings from older versions. v2 (2026-11-12): the default level became Hard (the closest to
 * the original), so a saved default that is still the old default, Medium, moves to Hard; Easy, picked
 * on purpose, is kept. v3 (2026-12-05): the default sound became Soft Piano, so a saved sound that is
 * still the old default (Concert Grand with its own hall reverb) moves to Soft Piano and its reverb; a
 * sound picked on purpose, or a changed reverb, is kept. v5 (2026-12-29): the default look, Studio Blue, has
 * no falling glow (it could make the roll stutter), so a saved Studio Blue look with the old default glow
 * loses it once; a glow set by hand is kept. v6 (2026-12-29): no theme has it anymore, so the other themes' old
 * glow goes the same way. v8 (2027-01-01): note names follow the language ('auto': ドレミ in Japanese, letters elsewhere);
 * saved letters were the old default, so they move once; letters picked after that, and every other style, are kept.
 */
export function migrateSettings(persisted: unknown, version: number): unknown {
  const p = (persisted && typeof persisted === 'object' ? { ...(persisted as Record<string, unknown>) } : {}) as Record<string, unknown>;
  if (version < 2 && (p.defaultDifficulty === 'medium' || p.defaultDifficulty === undefined)) p.defaultDifficulty = 'hard';
  const audio = p.audio && typeof p.audio === 'object' ? (p.audio as Record<string, unknown>) : null;
  if (version < 3 && audio && audio.presetId === 'concert-grand' && audio.reverbType === 'hall' && audio.reverbMix === 0.22) {
    p.audio = { ...audio, presetId: DEFAULT_AUDIO_SETTINGS.presetId, reverbMix: DEFAULT_AUDIO_SETTINGS.reverbMix };
  }
  // the default frame rate became 30 (half the export time); 60 was the old default, so it moves once
  const ex = p.exportSettings && typeof p.exportSettings === 'object' ? (p.exportSettings as Record<string, unknown>) : null;
  if (version < 4 && ex && ex.fps === 60) p.exportSettings = { ...ex, fps: 30 };
  const v = p.visual && typeof p.visual === 'object' ? (p.visual as Partial<VisualSettings>) : null;
  if (version < 5 && v && v.fallingGlow === 0.35 && v.colorMode === 'hand' && v.rightColor === '#4f9dff' && v.leftColor === '#f5a524') p.visual = { ...v, fallingGlow: 0 };
  if (version < 6 && v && (v.fallingGlow === 0.35 || (v.fallingGlow === 0.7 && v.rightColor === '#f4a6c6' && v.leftColor === '#b7a4ff'))) p.visual = { ...v, fallingGlow: 0 };
  // v7 (2026-12-30): the key and pedal noises are off for everyone; whoever wants them switches them on again
  const sound = p.audio as Record<string, unknown> | undefined;
  if (version < 7 && sound?.mechanicalNoise) p.audio = { ...sound, mechanicalNoise: false };
  const look = p.visual as Partial<VisualSettings> | undefined;
  if (version < 8 && look?.labels?.style === 'letter') p.visual = { ...look, labels: { ...look.labels, style: 'auto' } };
  return p;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      visual: DEFAULT_VISUAL,
      audio: DEFAULT_AUDIO_SETTINGS,
      practice: { countIn: false, metronome: false, metronomeVolume: 0.6, waitMode: false, timingWindowMs: 150 },
      defaultDifficulty: 'hard',
      detectionPreset: 'piano',
      customDetection: EXTRACTION_PRESETS.piano,
      backendUrl: '',
      exportSettings: DEFAULT_EXPORT,
      exportPresets: [],
      reducedMotion: false,
      sheet: DEFAULT_SHEET,
      setSheet: (patch) => set((s) => ({ sheet: { ...s.sheet, ...patch } })),
      setVisual: (patch) => set((s) => ({ visual: { ...s.visual, ...patch } })),
      replaceVisual: (v) => set({ visual: v }),
      setLabels: (patch) => set((s) => ({ visual: { ...s.visual, labels: { ...s.visual.labels, ...patch }, labelsHiddenByTheme: false } })),
      setBackground: (patch) => set((s) => ({ visual: { ...s.visual, background: { ...s.visual.background, ...patch } } })),
      setDecal: (patch) => set((s) => ({ visual: { ...s.visual, decal: { ...s.visual.decal, ...patch } } })),
      setEffects: (patch) => set((s) => ({ visual: { ...s.visual, effects: { ...s.visual.effects, ...patch } } })),
      setAudio: (patch) => set((s) => ({ audio: { ...s.audio, ...patch } })),
      setPractice: (patch) => set((s) => ({ practice: { ...s.practice, ...patch } })),
      set: (patch) => set(patch),
      setExport: (patch) => set((s) => ({ exportSettings: { ...s.exportSettings, ...patch } })),
      resetVisual: () => set({ visual: DEFAULT_VISUAL }),
      resetAudio: () => set({ audio: DEFAULT_AUDIO_SETTINGS }),
    }),
    {
      name: 'pianovision-settings', // storage key predates the rename; keep so saved settings survive
      version: 8,
      migrate: migrateSettings,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState>;
        return {
          ...current,
          ...p,
          visual: {
            ...current.visual,
            ...(p.visual ?? {}),
            labels: { ...current.visual.labels, ...(p.visual?.labels ?? {}) },
            background: { ...current.visual.background, ...(p.visual?.background ?? {}) },
            decal: { ...current.visual.decal, ...(p.visual?.decal ?? {}) },
            effects: { ...current.visual.effects, ...(p.visual?.effects ?? {}) },
          },
          audio: { ...current.audio, ...(p.audio ?? {}) },
          practice: { ...current.practice, ...(p.practice ?? {}) },
          exportSettings: { ...current.exportSettings, ...(p.exportSettings ?? {}) },
          sheet: { ...current.sheet, ...(p.sheet ?? {}) },
        };
      },
    },
  ),
);

// the sheet maker reads its display options from lib/sheet/display.ts
const syncSheetDisplay = (s: SheetSettings) => setSheetDisplay({ dynamics: s.dynamics !== false, chords: !!s.chords, pedal: !!s.pedal });
syncSheetDisplay(useSettings.getState().sheet);
useSettings.subscribe((st, prev) => {
  if (st.sheet !== prev.sheet) syncSheetDisplay(st.sheet);
});

/** Extraction parameters of a detection preset (default: the current one). */
export function detectionParams(preset: string = useSettings.getState().detectionPreset): ExtractionParams {
  const s = useSettings.getState();
  if (preset === 'custom') return s.customDetection;
  return EXTRACTION_PRESETS[preset as keyof typeof EXTRACTION_PRESETS] ?? EXTRACTION_PRESETS[s.detectionPreset === 'custom' ? 'piano' : s.detectionPreset];
}
