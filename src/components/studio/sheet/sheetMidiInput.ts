/**
 * Write mode from a plugged-in MIDI keyboard: while Write mode is on and "MIDI keyboard" is on in
 * its tools, each key pressed writes that pitch at its hand's cursor (lib/sheet/midiEntry.ts), one
 * undo step per note or chord. Web MIDI (lib/midiInput/webmidi.ts, shared with practice) is only
 * asked for once the switch is on. The keys sound through the Studio's piano (state/practiceRuntime.ts)
 * unless "Play sound" is off.
 */
import { useEffect } from 'react';
import { midiInput, midiSupported, type MidiDevice, type MidiInputEvent } from '../../../lib/midiInput/webmidi';
import { MidiChordGrouper, midiStepOp } from '../../../lib/sheet/midiEntry';
import { writeLength } from '../../../lib/sheet/write';
import { runSheetEdit, sheetCtx } from '../../../state/sheetEdit';
import { useSettings } from '../../../state/settingsStore';
import { useSheetUi, type SheetUiState } from '../../../state/sheetUi';
import { writeState } from './sheetWrite';

const grouper = new MidiChordGrouper();

/** A key of a MIDI keyboard: a note (or a chord tone) at its hand's cursor. */
function onMidi(e: MidiInputEvent) {
  // the computer keyboard plays the piano roll; it writes with its letters instead
  if (e.device === 'computer') return;
  if (e.type === 'noteoff') return grouper.noteOff(e.midi);
  if (e.type !== 'noteon') return; // the sustain pedal plays no part in step entry
  const ctx = sheetCtx();
  if (!ctx) return;
  const ui = useSheetUi.getState();
  const s = useSettings.getState().sheet;
  const step = grouper.noteOn(e.midi, e.velocity, e.at ?? performance.now(), { autoHand: !!s.midiAutoHand, split: s.midiSplit ?? 60, hand: ui.writeHand });
  if (!step) return;
  const w = writeState(ctx);
  const len = writeLength(ctx, ui.addLen, ui.triplet, w[step.hand]);
  const { result, cursors } = midiStepOp(ctx, { R: w.R, L: w.L }, step, len);
  if (result.edit) {
    const edit = result.edit;
    // the notes of one chord (both hands' when played together) are one undo step
    runSheetEdit(() => edit, { quiet: true, coalesceKey: `midi-write:${step.undo}`, coalesceMs: Infinity });
  }
  ui.set({ write: { ...w, [step.hand]: Math.max(0, cursors[step.hand]), last: { ...w.last, [step.hand]: step.midi } }, writeHand: step.hand });
}

const setMidi = (midi: SheetUiState['midi']) => useSheetUi.getState().set({ midi });
const connected = (d: MidiDevice[]) => d.filter((x) => x.state === 'connected').map((x) => x.name);

/** Listens to MIDI keyboards while `active` (Write mode on) and the "MIDI keyboard" switch is on. */
export function useSheetMidi(active: boolean): void {
  const on = useSettings((s) => !!s.sheet.midiWrite);
  const sound = useSettings((s) => s.sheet.midiSound !== false);
  const live = active && on && midiSupported();
  useEffect(() => {
    if (!live) return;
    let alive = true;
    setMidi({ state: midiInput.enabled ? 'on' : 'asking', devices: connected(midiInput.devices), error: null });
    const offDevices = midiInput.onDevices((d) => alive && setMidi({ state: 'on', devices: connected(d), error: null }));
    const offNotes = midiInput.subscribe(onMidi);
    midiInput
      .enable()
      .then((d) => alive && setMidi({ state: 'on', devices: connected(d), error: null }))
      .catch((err: Error) => alive && setMidi({ state: 'error', devices: [], error: err.message }));
    return () => {
      alive = false;
      offDevices();
      offNotes();
      grouper.reset();
      setMidi({ state: 'off', devices: [], error: null });
    };
  }, [live]);
  useEffect(() => {
    midiInput.muteSound = live && !sound;
    return () => {
      midiInput.muteSound = false;
    };
  }, [live, sound]);
}
