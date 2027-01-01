import { useState } from 'react';
import { Undo2, Redo2, Trash2, Magnet, ArrowUp, ArrowDown, Hand, Wand2, MousePointer2, BoxSelect, ArrowUpFromLine, BetweenHorizontalStart } from 'lucide-react';
import { currentArrangement, useStudio } from '../../state/studioStore';
import { useTransport } from '../../state/transportStore';
import { useSettings } from '../../state/settingsStore';
import { Button, IconButton, Select, cn } from '../ui';
import { editPoint, notesFrom } from '../../state/editPoint';
import { beatsInBar, insertTime } from '../../lib/sheet/insertTime';
import { formatLabel, noteName } from '../../lib/music/theory';
import { lang } from '../../i18n';
import type { Note } from '../../lib/music/types';

/** How long a note sounds after its key is let go (Note.ring, s); 'normal': the pedal decides. */
const SUSTAIN: { value: string; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: '0', label: 'Stops with the key' },
  { value: '0.5', label: 'Rings ½ second' },
  { value: '1', label: 'Rings 1 second' },
  { value: '2', label: 'Rings 2 seconds' },
  { value: '4', label: 'Rings 4 seconds' },
];
/** A note's share of the song's reverb (Note.reverb). */
const REVERB: { value: string; label: string }[] = [
  { value: '0', label: 'No reverb' },
  { value: '0.5', label: 'Less reverb' },
  { value: 'normal', label: 'Normal' },
  { value: '2', label: 'More reverb' },
  { value: '4', label: 'Lots of reverb' },
];

/** How much time to put in: [beats, or bars]. */
const AMOUNTS: { value: string; label: string; beats?: number; bars?: number }[] = [
  { value: 'b0.25', label: '¼ beat', beats: 0.25 },
  { value: 'b0.5', label: '½ beat', beats: 0.5 },
  { value: 'b1', label: '1 beat', beats: 1 },
  { value: 'b2', label: '2 beats', beats: 2 },
  { value: 'm1', label: '1 bar', bars: 1 },
  { value: 'm2', label: '2 bars', bars: 2 },
  { value: 'm4', label: '4 bars', bars: 4 },
  { value: 'm8', label: '8 bars', bars: 8 },
];

/** Empty time put in at one point: everything from there on moves up (lib/sheet/insertTime.ts). */
function InsertTime({ onClose }: { onClose: () => void }) {
  const song = useStudio((s) => s.song);
  const picked = useStudio((s) => s.selection.size > 0);
  const [amount, setAmount] = useState('m1');
  if (!song) return null;
  const insert = () => {
    const at = editPoint();
    const a = AMOUNTS.find((x) => x.value === amount)!;
    if (at === null) return;
    const beats = a.beats ?? a.bars! * beatsInBar(song, at);
    useStudio.getState().editSong((s) => insertTime(s, at, beats, useStudio.getState().difficulty) ?? {});
  };
  return (
    <div className="flex basis-full flex-wrap items-center gap-2 rounded-lg border border-ink-700 bg-ink-850 px-2.5 py-2" role="group" aria-label="Insert time" data-testid="insert-time">
      <span className="text-ink-200">Empty time</span>
      <Select value={amount} onChange={setAmount} options={AMOUNTS.map(({ value, label }) => ({ value, label }))} />
      <Button size="sm" variant="primary" onClick={insert}>
        Insert
      </Button>
      <span className="min-w-0 flex-1 basis-[220px] text-[12px] leading-snug text-ink-300">
        {picked ? 'Goes in before the first picked note.' : 'Goes in at the line above the keys. Or pick a note to put it before that one.'} Everything after it moves up, on every level.
        {(song.hasAudio || song.handVideo) && <span className="text-warn"> The original recording can’t move with it, so from there on it won’t match the notes.</span>}
      </span>
      <Button size="sm" variant="ghost" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}

/** C4, or ド (C4) where notes are named that way. */
const nameOf = (midi: number) => (lang() === 'ja' ? `${formatLabel(midi, 'solfege', 'sharps', undefined, 'ja')} (${noteName(midi)})` : noteName(midi));

/** One setting of the selected notes: what they have now ("Mixed" when they differ), and a choice for all of them. */
function NoteSelect({ label, field, options, notes, off }: { label: string; field: 'ring' | 'reverb'; options: { value: string; label: string }[]; notes: Note[]; off?: boolean }) {
  const edit = useStudio((s) => s.edit);
  const of = (n: Note) => (n[field] === undefined ? 'normal' : String(n[field]));
  const first = of(notes[0]);
  const same = notes.every((n) => of(n) === first);
  const now = same && options.some((o) => o.value === first) ? first : 'mixed';
  return (
    <label className="flex items-center gap-1.5 text-ink-300">
      {label}
      <select
        value={off ? 'off' : now}
        disabled={off}
        data-testid={`note-${field}`}
        onChange={(e) => {
          const ids = new Set(notes.map((n) => n.id));
          const v = e.target.value;
          edit((all) =>
            all.map((n) => {
              if (!ids.has(n.id)) return n;
              const next = { ...n };
              if (v === 'normal') delete next[field];
              else next[field] = Number(v);
              return next;
            }),
          );
        }}
        className={cn(field === 'ring' ? 'w-[146px]' : 'w-[118px]', 'focus-ring h-8 rounded-md sm:w-auto border border-ink-700 bg-ink-850 px-2 text-[12.5px] text-ink-100 disabled:opacity-60')}
      >
        {off && <option value="off">Off in the Sound tab</option>}
        {now === 'mixed' && (
          <option value="mixed" disabled>
            Mixed
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EditToolbar() {
  const s = useStudio();
  const tr = useTransport();
  const arr = useStudio(currentArrangement);
  const reverbOff = useSettings((x) => x.audio.reverbType === 'off' || x.audio.reverbMix <= 0);
  const [inserting, setInserting] = useState(false);
  const sel = s.selection;
  const loop = tr.loopEnabled ? tr.loop : null;
  const selected = arr?.notes.filter((n) => sel.has(n.id)) ?? [];
  const single = selected.length === 1 ? selected[0] : null;
  const avgVel = selected.length ? selected.reduce((a, n) => a + n.vel, 0) / selected.length : 0;
  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-ink-800 bg-ink-900/95 px-3 py-1.5 text-[12.5px]">
      <span className="mr-1 flex items-center gap-1.5 rounded-md bg-accent-500/15 px-2 py-1 text-[11.5px] font-semibold text-accent-300">
        <MousePointer2 size={13} /> EDIT
      </span>
      <IconButton size="sm" label="Undo (Ctrl+Z)" disabled={!s.past.length} onClick={s.undo}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton size="sm" label="Redo (Ctrl+Shift+Z)" disabled={!s.future.length} onClick={s.redo}>
        <Redo2 size={16} />
      </IconButton>
      <div className="mx-1 h-5 w-px bg-ink-700" />
      <IconButton size="sm" label="Snap to grid" active={tr.snap} onClick={() => tr.set({ snap: !tr.snap })}>
        <Magnet size={16} />
      </IconButton>
      <Select<number>
        value={tr.gridDivision}
        onChange={(gridDivision) => tr.set({ gridDivision })}
        options={[
          { value: 1, label: '1/4' },
          { value: 2, label: '1/8' },
          { value: 3, label: '1/8T' },
          { value: 4, label: '1/16' },
          { value: 8, label: '1/32' },
        ]}
      />
      <div className="mx-1 h-5 w-px bg-ink-700" />
      <IconButton
        size="sm"
        label={loop ? 'Select the notes from A to B' : 'Select all notes'}
        onClick={() => s.select((arr?.notes ?? []).filter((n) => !loop || (n.start >= loop.start - 0.001 && n.start < loop.end)).map((n) => n.id))}
      >
        <BoxSelect size={16} />
      </IconButton>
      <IconButton size="sm" label="Select every note from here on (Shift+A)" onClick={() => s.select(notesFrom())}>
        <ArrowUpFromLine size={16} />
      </IconButton>
      <IconButton size="sm" label="Insert time here" active={inserting} onClick={() => setInserting(!inserting)}>
        <BetweenHorizontalStart size={16} />
      </IconButton>
      <IconButton size="sm" label="Transpose up (↑, Shift = octave)" disabled={!sel.size} onClick={() => s.transposeSelected(1)}>
        <ArrowUp size={16} />
      </IconButton>
      <IconButton size="sm" label="Transpose down (↓)" disabled={!sel.size} onClick={() => s.transposeSelected(-1)}>
        <ArrowDown size={16} />
      </IconButton>
      <button disabled={!sel.size} onClick={() => s.setHandSelected('L')} className="focus-ring h-8 rounded-md px-2 font-semibold text-lh hover:bg-ink-700 disabled:opacity-40" title="Assign to left hand (L)">
        L
      </button>
      <button disabled={!sel.size} onClick={() => s.setHandSelected('R')} className="focus-ring h-8 rounded-md px-2 font-semibold text-rh hover:bg-ink-700 disabled:opacity-40" title="Assign to right hand (R)">
        R
      </button>
      <IconButton size="sm" label="Swap hands (H)" disabled={!sel.size} onClick={() => s.setHandSelected('toggle')}>
        <Hand size={16} />
      </IconButton>
      <IconButton size="sm" label={`Quantize ${sel.size ? 'selection' : 'all notes'} to grid (Q)`} onClick={() => s.quantizeSelected(tr.gridDivision)}>
        <Wand2 size={16} />
      </IconButton>
      <IconButton size="sm" label="Delete (Del)" disabled={!sel.size} onClick={s.deleteSelected} className="hover:text-bad">
        <Trash2 size={16} />
      </IconButton>
      {selected.length > 0 && (
        <>
          <div className="mx-1 h-5 w-px bg-ink-700" />
          <label className="flex items-center gap-2 text-ink-300">
            Velocity
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.01}
              value={avgVel}
              className="w-24"
              style={{ ['--fill' as string]: `${avgVel * 100}%` }}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                s.edit((notes) => notes.map((n) => (sel.has(n.id) ? { ...n, vel: v } : n)), { coalesceKey: 'velocity' });
              }}
              aria-label="Velocity of selected notes"
            />
            <span className="w-8 font-mono text-[11.5px] text-ink-100">{Math.round(avgVel * 127)}</span>
          </label>
          <NoteSelect label="Sustain" field="ring" options={SUSTAIN} notes={selected} />
          <NoteSelect label="Reverb" field="reverb" options={REVERB} notes={selected} off={reverbOff} />
        </>
      )}
      <span className={cn('ml-auto text-[11.5px] text-ink-300', !selected.length && 'hidden sm:inline')}>
        {single
          ? `${nameOf(single.midi)} · ${single.start.toFixed(2)}s · ${single.dur.toFixed(2)}s · ${single.hand === 'L' ? 'left' : 'right'}`
          : selected.length
            ? `${selected.length} notes selected`
            : 'Double-click to add · drag to move · drag ends to resize · shift-drag to select'}
      </span>
      {inserting && <InsertTime onClose={() => setInserting(false)} />}
    </div>
  );
}
