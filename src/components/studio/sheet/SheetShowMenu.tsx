/**
 * "Show" menu of the sheet music toolbar: what the sheet writes besides the notes (dynamics read
 * from the playing, chord symbols, pedal marks). Display only; the same switches are in Settings.
 */
import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useSettings } from '../../../state/settingsStore';
import { IconButton, Toggle } from '../../ui';

export function SheetDisplayToggles() {
  const sheet = useSettings((s) => s.sheet);
  const setSheet = useSettings((s) => s.setSheet);
  return (
    <>
      <Toggle label="Dynamics" hint="p, mf, f… from how loud the notes are" checked={sheet.dynamics} onChange={(dynamics) => setSheet({ dynamics })} />
      <Toggle label="Chord symbols" hint="C, G/B, Am… above the music" checked={sheet.chords} onChange={(chords) => setSheet({ chords })} />
      <Toggle label="Pedal marks" hint="The sustain pedal you hear in playback" checked={sheet.pedal} onChange={(pedal) => setSheet({ pedal })} />
    </>
  );
}

export function SheetShowMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <IconButton size="sm" label="Show on the sheet" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="sheet-show">
        <SlidersHorizontal size={15} />
      </IconButton>
      {open && (
        <div className="panel absolute top-full right-0 z-30 mt-2 flex w-64 flex-col gap-2 p-3 shadow-xl" role="group" aria-label="Show on the sheet" data-testid="sheet-show-menu">
          <span className="text-[12px] font-semibold text-ink-200">Show on the sheet</span>
          <SheetDisplayToggles />
        </div>
      )}
    </div>
  );
}
