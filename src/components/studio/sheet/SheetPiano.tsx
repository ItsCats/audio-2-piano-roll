/**
 * Write mode's on-screen piano: a key writes that exact pitch at the cursor (Shift+click, or the
 * phone's Chord toggle: added to the chord just written) and sounds through the Studio's piano.
 * On a computer it is a strip under the sheet (about two octaves); on a phone it is docked at the
 * bottom with white keys at least 44 px wide, under a row of lengths and above a row of the hand,
 * octave, chord, backspace, undo and bar tools (SheetWritePad). The keys are drawn as the games'
 * mini piano draws them (lib/games/instruments.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Delete as BackIcon, Undo2, X } from 'lucide-react';
import { clampPianoStart, noteName, pianoKeys, pianoTop, PIANO_HI, PIANO_LO, whiteKeysFor } from '../../../lib/games/instruments';
import { pianoStartFor } from '../../../lib/sheet/write';
import { useSheetUi } from '../../../state/sheetUi';
import { useSettings } from '../../../state/settingsStore';
import { useStudio } from '../../../state/studioStore';
import { getPlayer } from '../../../state/playback';
import { sheetCtx } from '../../../state/sheetEdit';
import { cn } from '../../ui';
import { placeCursor, setWriteLength, toggleWriteDot, toggleWriteTriplet, writeBack, writePitch, writeRest, writeState } from './sheetWrite';

/** White keys of the computer's strip: two octaves and a C. */
const STRIP_WHITES = 15;

/** Sounds a key while it is held (at most a moment: a preview), unless the music is playing. */
function useKeySound() {
  const held = useRef(new Map<number, number>());
  const off = (midi: number) => {
    const t = held.current.get(midi);
    if (t === undefined) return;
    clearTimeout(t);
    held.current.delete(midi);
    try {
      getPlayer().liveNoteOff(midi);
    } catch {
      /* no audio yet */
    }
  };
  const on = (midi: number) => {
    const p = getPlayer();
    if (p.isPlaying) return;
    off(midi);
    try {
      p.liveNoteOn(midi, 0.7);
      held.current.set(midi, window.setTimeout(() => off(midi), 900));
    } catch {
      /* no audio yet */
    }
  };
  useEffect(() => {
    const h = held.current;
    return () => {
      for (const m of [...h.keys()]) {
        clearTimeout(h.get(m));
        try {
          getPlayer().liveNoteOff(m);
        } catch {
          /* gone */
        }
      }
      h.clear();
    };
  }, []);
  return { on, off };
}

/** The piano keys (both layouts). `dock`: the phone's (44 px keys at least, labels on C only). */
export function SheetPianoKeys({ dock, height }: { dock: boolean; height: number }) {
  const hand = useSheetUi((s) => s.writeHand);
  const pref = useSheetUi((s) => s.pianoStart[hand]);
  const chordNext = useSheetUi((s) => s.chordNext);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [down, setDown] = useState<ReadonlySet<number>>(new Set());
  const sound = useKeySound();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setWidth(el.getBoundingClientRect().width);
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const whites = pianoWhites(dock, width);
  const start = clampPianoStart(pref ?? pianoStartFor(hand, whites), whites);
  const keys = pianoKeys(start, whites);
  const whiteW = 100 / whites;
  const pointers = useRef(new Map<number, number>());
  const release = (id: number) => {
    const m = pointers.current.get(id);
    if (m === undefined) return;
    pointers.current.delete(id);
    sound.off(m);
    // a quick tap still shows the key going down
    window.setTimeout(() => setDown((d) => (d.has(m) ? new Set([...d].filter((x) => x !== m)) : d)), 90);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // no focus move, text selection, double-tap zoom or scroll from a key
    e.preventDefault();
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-midi]');
    if (!el || !box.current?.contains(el)) return;
    const midi = Number(el.dataset.midi);
    pointers.current.set(e.pointerId, midi);
    setDown((d) => new Set(d).add(midi));
    sound.on(midi);
    writePitch(midi, e.shiftKey || chordNext);
  };
  const onUp = (e: React.PointerEvent) => release(e.pointerId);
  return (
    <div
      ref={box}
      role="group"
      aria-label={`Piano keys, ${noteName(keys[0]?.midi ?? start)} to ${noteName(pianoTop(start, whites))}: a key writes that note at the cursor${dock ? '' : ' (Shift+click adds it to the chord)'}`}
      className="relative w-full overflow-hidden rounded-lg bg-[#1b1b20] select-none"
      style={{ height, touchAction: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
      onPointerDown={onPointerDown}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={onUp}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="sheet-piano-keys"
      data-start={start}
      data-whites={whites}
    >
      {width > 0 &&
        keys.map((k) => (
          <PianoKey key={k.midi} midi={k.midi} black={k.black} on={down.has(k.midi)} left={k.black ? (k.slot + 1) * whiteW - whiteW * 0.31 : k.slot * whiteW} width={k.black ? whiteW * 0.62 : whiteW} dock={dock} />
        ))}
    </div>
  );
}

/** How many white keys the piano shows in a width (phone: as many 44 px keys as fit). */
export function pianoWhites(dock: boolean, width: number): number {
  if (!width) return dock ? 8 : STRIP_WHITES;
  if (dock) return Math.min(15, whiteKeysFor(width));
  return width >= 600 ? STRIP_WHITES : Math.max(8, Math.floor(width / 40));
}

function PianoKey({ midi, black, on, left, width, dock }: { midi: number; black: boolean; on: boolean; left: number; width: number; dock: boolean }) {
  const c = midi % 12 === 0;
  return (
    <button
      type="button"
      tabIndex={-1}
      data-midi={midi}
      aria-label={noteName(midi)}
      data-testid={`sheet-piano-key-${midi}`}
      className={cn(
        'absolute top-0 flex flex-col items-center justify-end transition-colors duration-75',
        dock ? 'pb-1.5' : 'pb-1',
        // real piano colors in both the light and the dark look
        black
          ? cn('z-10 h-[60%] rounded-b-md border border-[#050507] shadow-[0_3px_4px_rgba(0,0,0,0.35)]', on ? 'bg-accent-600' : 'bg-[linear-gradient(#34343c,#101014)] hover:bg-[linear-gradient(#44444c,#202024)]')
          : cn('h-full rounded-b-md border border-[#b9b4a8]', on ? 'bg-accent-300' : 'bg-[linear-gradient(#fbfaf6,#ece9e0)] hover:bg-[linear-gradient(#ffffff,#f3f0e8)]'),
      )}
      style={{ left: `${left}%`, width: `${width}%`, touchAction: 'none' }}
      data-down={on || undefined}
    >
      {!black && c && <span className="text-[11px] font-semibold text-[#5f5b52]">{noteName(midi)}</span>}
    </button>
  );
}

/** Shifts the piano of the writing hand by octaves (‹ ›). */
function shiftPiano(dir: 1 | -1, whites: number) {
  const ui = useSheetUi.getState();
  const hand = ui.writeHand;
  const cur = clampPianoStart(ui.pianoStart[hand] ?? pianoStartFor(hand, whites), whites);
  let next = cur + dir * 12;
  if (next < PIANO_LO) next = cur;
  if (pianoTop(next, whites) > PIANO_HI) next = cur;
  ui.set({ pianoStart: { ...ui.pianoStart, [hand]: next } });
}

function rangeLabel(hand: 'R' | 'L', pref: number | null, whites: number) {
  const s = clampPianoStart(pref ?? pianoStartFor(hand, whites), whites);
  return `${noteName(s)}–${noteName(pianoTop(s, whites))}`;
}

/** The computer's piano strip under the sheet (Write mode with "Piano" on). */
export function SheetPianoStrip() {
  const hand = useSheetUi((s) => s.writeHand);
  const pref = useSheetUi((s) => s.pianoStart[hand]);
  const setSheet = useSettings((s) => s.setSheet);
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setW(el.getBoundingClientRect().width);
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const whites = pianoWhites(false, w);
  const btn = 'focus-ring flex h-9 w-9 items-center justify-center rounded-lg text-ink-100 hover:bg-ink-700 disabled:opacity-35';
  return (
    <div className="flex shrink-0 items-stretch gap-2 border-t border-ink-800 bg-ink-900 px-3 py-2" data-testid="sheet-piano" role="region" aria-label="Piano for writing notes">
      <div className="flex w-[124px] shrink-0 flex-col justify-between gap-1 py-0.5">
        <div className="flex items-center justify-between">
          <button type="button" className={btn} aria-label="Piano an octave lower" title="An octave lower" onPointerDown={(e) => e.preventDefault()} onClick={() => shiftPiano(-1, whites)} data-testid="sheet-piano-down">
            <ChevronLeft size={18} />
          </button>
          <span className="font-mono text-[11.5px] text-ink-200 tabular-nums" aria-live="polite" data-testid="sheet-piano-range">
            {rangeLabel(hand, pref, whites)}
          </span>
          <button type="button" className={btn} aria-label="Piano an octave higher" title="An octave higher" onPointerDown={(e) => e.preventDefault()} onClick={() => shiftPiano(1, whites)} data-testid="sheet-piano-up">
            <ChevronRight size={18} />
          </button>
        </div>
        <p className="px-1 text-[11px] leading-snug text-ink-400">
          <span className={hand === 'L' ? 'text-lh' : 'text-rh'}>{hand === 'L' ? 'Left' : 'Right'} hand</span> · Shift+click adds to the chord
        </p>
        <button type="button" className="focus-ring flex h-7 items-center gap-1 self-start rounded-md px-1.5 text-[11.5px] text-ink-300 hover:bg-ink-700 hover:text-ink-100" onPointerDown={(e) => e.preventDefault()} onClick={() => setSheet({ writePiano: false })} data-testid="sheet-piano-hide">
          <X size={13} /> Hide piano
        </button>
      </div>
      <div ref={ref} className="mx-auto min-w-0 max-w-[1100px] flex-1">
        <SheetPianoKeys dock={false} height={104} />
      </div>
    </div>
  );
}

const LENS: [number, string, string][] = [
  [3, '16th', '16th note'],
  [6, '8th', '8th note'],
  [12, 'Qtr', 'Quarter note'],
  [24, 'Half', 'Half note'],
  [48, 'Whole', 'Whole note'],
];

/** A 44 px button of the phone's write pad (acts on tap, no double-tap zoom). */
function PadButton({ label, onClick, active, disabled, children, testId, className }: { label: string; onClick: () => void; active?: boolean; disabled?: boolean; children: React.ReactNode; testId?: string; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onClick()}
      className={cn(
        'focus-ring flex h-11 min-w-0 flex-1 items-center justify-center gap-0.5 rounded-lg px-0.5 text-[13px] font-medium transition-colors aria-disabled:opacity-35',
        active ? 'bg-accent-500/30 text-accent-100 ring-1 ring-accent-400/60' : 'bg-ink-800 text-ink-100 active:bg-ink-700',
        className,
      )}
      style={{ touchAction: 'manipulation' }}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/**
 * The phone's Write pad (mockup: lengths, the piano, then octave / chord / hands / backspace / undo
 * / bars), docked at the bottom above the safe area.
 */
export function SheetWritePad() {
  const ui = useSheetUi();
  const past = useStudio((s) => s.past.length);
  const undo = useStudio((s) => s.undo);
  const difficulty = useStudio((s) => s.difficulty);
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(360);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setW(el.getBoundingClientRect().width);
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const whites = pianoWhites(true, w);
  const len = ui.addLen;
  const dotted = [9, 18, 36, 72].includes(len);
  const base = dotted ? len / 1.5 : len;
  const easy = difficulty === 'easy';
  const setHand = (h: 'L' | 'R') => {
    const ctx = sheetCtx();
    if (!ctx) return ui.set({ writeHand: h });
    placeCursor(h, writeState(ctx)[h]);
  };
  return (
    <div className="flex flex-col gap-1.5 px-2 pt-1 pb-1.5" data-testid="sheet-write-pad">
      <div className="flex gap-1" role="group" aria-label="Note length">
        {LENS.filter(([l]) => !easy || l >= 6).map(([l, short, long]) => (
          <PadButton key={l} label={long} active={base === l} onClick={() => setWriteLength(l)} testId={`sheet-write-len-${l}`}>
            {short}
          </PadButton>
        ))}
        <PadButton label="Dotted on/off" active={dotted} disabled={base === 3} onClick={toggleWriteDot} testId="sheet-write-dot">
          Dot
        </PadButton>
        {!easy && (
          <PadButton label="Triplet on/off" active={ui.triplet} onClick={toggleWriteTriplet} testId="sheet-write-triplet">
            3
          </PadButton>
        )}
        <PadButton label="A rest at the cursor" onClick={writeRest} testId="sheet-write-rest">
          Rest
        </PadButton>
      </div>
      <div ref={ref}>
        <SheetPianoKeys dock height={118} />
      </div>
      <div className="flex gap-1">
        <PadButton label={`Piano an octave lower (${rangeLabel(ui.writeHand, ui.pianoStart[ui.writeHand], whites)})`} onClick={() => shiftPiano(-1, whites)} testId="sheet-piano-down">
          <ChevronLeft size={17} />
          Oct
        </PadButton>
        <PadButton label="Chord: taps add to the chord just written" active={ui.chordNext} onClick={() => ui.set({ chordNext: !ui.chordNext })} testId="sheet-write-chord">
          Chord
        </PadButton>
        <PadButton label="Write with the left hand" active={ui.writeHand === 'L'} onClick={() => setHand('L')} testId="sheet-write-left">
          <span className="font-semibold text-lh">L</span>
        </PadButton>
        <PadButton label="Write with the right hand" active={ui.writeHand === 'R'} onClick={() => setHand('R')} testId="sheet-write-right">
          <span className="font-semibold text-rh">R</span>
        </PadButton>
        <PadButton label="Remove the last note written" onClick={writeBack} testId="sheet-write-back">
          <BackIcon size={18} />
        </PadButton>
        <PadButton label="Undo" disabled={!past} onClick={undo} testId="sheet-pad-undo">
          <Undo2 size={18} />
        </PadButton>
        <PadButton label="Bar tools: copy, paste, repeat, insert, delete" active={ui.barsSheet} onClick={() => ui.set({ barsSheet: !ui.barsSheet })} testId="sheet-bars-open">
          Bars
        </PadButton>
        <PadButton label={`Piano an octave higher (${rangeLabel(ui.writeHand, ui.pianoStart[ui.writeHand], whites)})`} onClick={() => shiftPiano(1, whites)} testId="sheet-piano-up">
          Oct
          <ChevronRight size={17} />
        </PadButton>
      </div>
    </div>
  );
}
