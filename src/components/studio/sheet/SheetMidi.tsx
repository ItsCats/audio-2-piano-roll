/**
 * The "MIDI keyboard" settings of Write mode: the switch (Web MIDI is asked for only once it is on),
 * the keyboard found, Auto hand with its split point, and Play sound. A menu in the computer's Write
 * tools; a panel in place of the write pad on a tablet. Browsers without Web MIDI (Safari on iPhone
 * and iPad) don't show it (Help says why).
 */
import { useEffect, useRef } from 'react';
import { ChevronDown, Keyboard } from 'lucide-react';
import { midiSupported } from '../../../lib/midiInput/webmidi';
import { noteName } from '../../../lib/games/instruments';
import { DEFAULT_SPLIT } from '../../../lib/sheet/midiEntry';
import { useSettings } from '../../../state/settingsStore';
import { useSheetUi } from '../../../state/sheetUi';
import { cn } from '../../ui';

/** Split points offered for Auto hand: C2 to C6. */
const SPLITS = Array.from({ length: 49 }, (_, i) => 36 + i);

function Check({ label, hint, checked, onChange, testId, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; testId: string; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-ink-800', disabled && 'cursor-default opacity-45 hover:bg-transparent')}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-accent-500" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span className="flex flex-col">
        <span className="text-[13px] text-ink-100">{label}</span>
        {hint && <span className="text-[11.5px] leading-snug text-ink-400">{hint}</span>}
      </span>
    </label>
  );
}

/** The settings themselves (both layouts). */
export function MidiSettings() {
  const sheet = useSettings((s) => s.sheet);
  const setSheet = useSettings((s) => s.setSheet);
  const midi = useSheetUi((s) => s.midi);
  const on = !!sheet.midiWrite;
  const split = sheet.midiSplit ?? DEFAULT_SPLIT;
  const found =
    midi.state === 'asking'
      ? 'Looking for a MIDI keyboard…'
      : midi.state === 'error'
        ? `The browser didn’t allow MIDI${midi.error ? `: ${midi.error.replace(/^MIDI access was denied: /, '')}` : ''}`
        : midi.devices.length
          ? `Connected: ${midi.devices.join(', ')}`
          : 'No MIDI keyboard found. Plug one in: it shows up here.';
  return (
    <div className="flex flex-col gap-0.5" data-testid="sheet-midi-settings">
      <Check label="MIDI keyboard" hint="Each key you press writes that note at the cursor. Keys pressed together make a chord." checked={on} onChange={(v) => setSheet({ midiWrite: v })} testId="sheet-midi-on" />
      {on && (
        <p className={cn('mx-2 mb-1 rounded-md bg-ink-800 px-2 py-1 text-[12px]', midi.devices.length ? 'text-ink-100' : 'text-ink-300')} aria-live="polite" data-testid="sheet-midi-device">
          {found}
        </p>
      )}
      <Check label="Auto hand" hint="Keys below the split write the left hand, the others the right hand, each at its own cursor." checked={!!sheet.midiAutoHand} disabled={!on} onChange={(v) => setSheet({ midiAutoHand: v })} testId="sheet-midi-auto" />
      <label className={cn('ml-8 flex items-center gap-2 px-2 pb-1 text-[12.5px] text-ink-300', (!on || !sheet.midiAutoHand) && 'opacity-45')}>
        Left hand below
        <select
          className="focus-ring h-7 rounded-md border border-ink-600 bg-ink-800 px-1 text-[12.5px] text-ink-100"
          value={split}
          disabled={!on || !sheet.midiAutoHand}
          onChange={(e) => setSheet({ midiSplit: Number(e.target.value) })}
          data-testid="sheet-midi-split"
        >
          {SPLITS.map((m) => (
            <option key={m} value={m}>
              {noteName(m)}
              {m === 60 ? ' (middle C)' : ''}
            </option>
          ))}
        </select>
      </label>
      <Check label="Play sound" hint="Turn off when the keyboard makes its own sound." checked={sheet.midiSound !== false} disabled={!on} onChange={(v) => setSheet({ midiSound: v })} testId="sheet-midi-sound" />
      <p className="px-2 pt-1 text-[11.5px] leading-snug text-ink-400">Notes are written one step at a time, with the length chosen in the tools. Recording as you play in time is coming later.</p>
    </div>
  );
}

/** The computer's "MIDI" button in the Write tools (none without Web MIDI). */
export function MidiMenuButton() {
  const open = useSheetUi((s) => s.midiPanel);
  const set = useSheetUi((s) => s.set);
  const on = useSettings((s) => !!s.sheet.midiWrite);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && set({ midiPanel: false });
    // Esc closes the menu only (Write mode stays on)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      set({ midiPanel: false });
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open, set]);
  if (!midiSupported()) return null;
  return (
    <span ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Write with a MIDI keyboard"
        onPointerDown={(e) => e.pointerType === 'mouse' && e.preventDefault()}
        onClick={() => set({ midiPanel: !open })}
        className={cn(
          'focus-ring inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-[12.5px] font-medium',
          open || on ? 'bg-accent-500/25 text-accent-200' : 'text-ink-100 hover:bg-ink-700/70',
          on && !open && 'ring-1 ring-accent-500/50',
        )}
        data-testid="sheet-midi-menu"
      >
        <Keyboard size={15} />
        MIDI
        <ChevronDown size={13} />
      </button>
      {open && (
        <div role="dialog" aria-label="MIDI keyboard" className="panel absolute top-full right-0 z-50 mt-1 w-[300px] p-1.5 shadow-2xl" data-testid="sheet-midi-panel">
          <MidiSettings />
        </div>
      )}
    </span>
  );
}
