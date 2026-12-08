/** UI state of editing on the sheet: Add mode and its note length, the context menu, close-note chips. */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { BarClip, BarHands } from '../lib/sheet/bars';
import type { MidiWriteState } from '../lib/sheet/midiEntry';

export type SheetPicker = 'dyn' | 'text' | 'key' | 'time' | 'tempo';

export interface SheetUiState {
  /**
   * Write mode ("Add" on phones): clicks / taps on the staff place notes, and on a keyboard letters
   * write notes at the cursor (components/studio/sheet/sheetWrite.ts).
   */
  addMode: boolean;
  /** Length (divisions) of notes placed in Write mode (a palette value, dotted ones included). */
  addLen: number;
  /**
   * Write mode's cursor of each hand (divisions) and the last pitch written by each (the next
   * letter goes near it), for the song and level in `key` (`songId:level`); null: not placed yet.
   */
  write: { key: string; R: number; L: number; last: { R: number | null; L: number | null } } | null;
  /** The hand Write mode writes with (Tab switches). */
  writeHand: 'R' | 'L';
  /** A song just made with "Write music": the Studio opens it in Write mode once (its id). */
  openWrite: string | null;
  /** Triplet lengths offered on beats (Length chips). */
  triplet: boolean;
  /** Context menu at host-independent client coordinates (touch: a long press, shown as an action sheet). */
  menu: { x: number; y: number; touch?: boolean; chordIds?: number[]; barIds?: number[] } | null;
  /** A note just placed by a tap ("Added G4 · Undo"); `past` is the undo depth right after it. */
  added: { label: string; past: number; at: number } | null;
  /** Touch: taps add notes to the selection or take them out ("Select more"). */
  selectMore: boolean;
  /** The shortcuts and tips sheet is open. */
  help: boolean;
  /** The "bigger notes are easier to tap" hint was closed (for this visit). */
  zoomHintClosed: boolean;
  /** Notes under the last click that were close together (pitches to switch between). */
  chips: { ids: number[]; label: string }[];
  /** Open popover of the desktop edit bar (Marks, Bar). */
  panel: 'marks' | 'bar' | null;
  /** Open picker (in the popover, or above the phone dock). */
  picker: SheetPicker | null;
  /** The popover was opened by a shortcut (D, W, K, M, Shift+T): applying closes it again. */
  viaKey: boolean;
  /** Dynamics and hairpins change the loudness of the notes ("Change loudness"). */
  bake: boolean;
  /** The phone dock / side rail is folded away (status line and Undo / Redo stay). */
  collapsed: boolean;
  /** Tab of the phone dock. */
  tab: 'notes' | 'marks' | 'bar';
  /**
   * Selected bars (measure indexes, `from` where the selection started) for the bar tools, for the
   * song and level in `key`; null: none.
   */
  barSel: { key: string; from: number; to: number } | null;
  /** Copied bars (the app's own clipboard; it stays when another song opens). */
  clip: { clip: BarClip; label: string } | null;
  /** The bar tools work on both hands, or one. */
  barHands: BarHands;
  /** The phone's sheet of bar tools is open. */
  barsSheet: boolean;
  /** The desktop "Bars" menu is open. */
  barsMenu: boolean;
  /** Phone Write mode: piano taps add to the chord just written (Chord toggle). */
  chordNext: boolean;
  /** The first key of the Write-mode piano for each hand (null: the hand's usual register). */
  pianoStart: { R: number | null; L: number | null };
  /**
   * Writing from a MIDI keyboard (components/studio/sheet/sheetMidiInput.ts): off, asking the browser,
   * listening (`devices`: the connected keyboards' names), or the browser said no (`error`).
   */
  midi: MidiWriteState;
  /** The phone / tablet Write dock shows the MIDI keyboard settings instead of the write pad. */
  midiPanel: boolean;
  set: (p: Partial<Omit<SheetUiState, 'set'>>) => void;
}

export const useSheetUi = create<SheetUiState>((set) => ({
  addMode: false,
  addLen: 12,
  write: null,
  writeHand: 'R',
  openWrite: null,
  triplet: false,
  menu: null,
  added: null,
  selectMore: false,
  help: false,
  zoomHintClosed: false,
  chips: [],
  panel: null,
  picker: null,
  viaKey: false,
  bake: true,
  tab: 'notes',
  collapsed: false,
  barSel: null,
  clip: null,
  barHands: 'both',
  barsSheet: false,
  barsMenu: false,
  chordNext: false,
  pianoStart: { R: null, L: null },
  midi: { state: 'off', devices: [], error: null },
  midiPanel: false,
  set: (p) => set(p),
}));

/** Phones and tablets (coarse pointer) or a narrow window: the sheet's edit tools are a bottom dock. */
export function useCompactSheetUi(): boolean {
  const q = '(pointer: coarse), (max-width: 639px)';
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setCompact(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return compact;
}

export type SheetDockLayout = 'row' | 'dock' | 'rail';

/**
 * Where the sheet's edit tools go: a toolbar row on a computer, a bottom dock on phones and tablets,
 * a side rail on a phone held sideways (short and wide: a bottom dock would cover most of the music).
 */
export function useSheetDockLayout(): SheetDockLayout {
  const compact = useCompactSheetUi();
  const q = '(orientation: landscape) and (max-height: 520px)';
  const [side, setSide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setSide(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return !compact ? 'row' : side ? 'rail' : 'dock';
}
