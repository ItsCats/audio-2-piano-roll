/**
 * The mini piano in "Play a game while you wait": free play, no score. Several fingers at once,
 * sliding across the keys plays each one (glissando), the computer keyboard plays it too (A row white
 * keys, Q row black keys, Z / X an octave down / up), and a sustain switch holds the notes.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { clampPianoStart, noteName, PIANO_COMPUTER_KEYS, pianoKeyOffset, pianoKeys, pianoTop, PIANO_HI, PIANO_LO, whiteKeysFor } from '../../lib/games/instruments';
import { createPianoAudio, type PianoAudio } from '../../lib/games/instrumentAudio';
import { cn } from '../ui';

export function MiniPiano({ muted, touch, held }: { muted: boolean; touch: boolean; /** the import's notice is over it: no keys */ held: boolean }) {
  const audio = useRef<PianoAudio | null>(null);
  if (!audio.current) audio.current = createPianoAudio(muted);
  useEffect(() => {
    const a = audio.current;
    return () => a?.close();
  }, []);
  useEffect(() => audio.current?.setMuted(muted), [muted]);

  const box = useRef<HTMLDivElement>(null);
  const [whites, setWhites] = useState(8);
  const [start, setStart] = useState(60);
  const [down, setDown] = useState<ReadonlySet<number>>(new Set());
  const [sustain, setSustain] = useState(false);
  useEffect(() => audio.current?.setSustain(sustain), [sustain]);

  // as many keys as fit (at least C to C); a wide screen starts an octave lower so middle C is mid-keyboard
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let first = true;
    const fit = () => {
      const n = whiteKeysFor(el.getBoundingClientRect().width);
      setWhites(n);
      setStart((s) => clampPianoStart(first && n >= 15 ? 48 : s, n));
      first = false;
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const keys = pianoKeys(start, whites);
  const top = pianoTop(start, whites);
  const shift = (d: number) => setStart((s) => clampPianoStart(Math.max(PIANO_LO, s + d), whites));

  /** which keys are sounding, from which source (a pointer, a computer key) */
  const sources = useRef(new Map<string, number>());
  const release = useCallback((src: string) => {
    const midi = sources.current.get(src);
    if (midi === undefined) return;
    sources.current.delete(src);
    if (![...sources.current.values()].includes(midi)) {
      audio.current?.up(midi);
      setDown((d) => {
        const n = new Set(d);
        n.delete(midi);
        return n;
      });
    }
  }, []);
  const press = useCallback((src: string, midi: number) => {
    const a = audio.current!;
    const prev = sources.current.get(src);
    if (prev === midi) return;
    if (prev !== undefined) release(src);
    a.unlock();
    sources.current.set(src, midi);
    a.down(midi);
    setDown((d) => new Set(d).add(midi));
  }, [release]);
  // the import's notice covers the piano: let go of everything
  useEffect(() => {
    if (held) for (const s of [...sources.current.keys()]) release(s);
  }, [held, release]);

  // pointers: each finger plays the key under it, sliding plays the next one
  const midiAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-midi]');
    return el && box.current?.contains(el) ? Number(el.dataset.midi) : null;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (held || e.button > 0) return;
    e.preventDefault();
    const m = midiAt(e.clientX, e.clientY);
    if (m !== null) press(`p${e.pointerId}`, m);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const src = `p${e.pointerId}`;
    if (!sources.current.has(src)) return;
    const m = midiAt(e.clientX, e.clientY);
    if (m === null) release(src);
    else press(src, m);
  };
  const onPointerUp = (e: React.PointerEvent) => release(`p${e.pointerId}`);

  // the computer keyboard
  const live = useRef({ start, held });
  live.current = { start, held };
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || live.current.held) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      if (e.key === 'z' || e.key === 'Z' || e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        if (!e.repeat) shift(e.key.toLowerCase() === 'z' ? -12 : 12);
        return;
      }
      const off = pianoKeyOffset(e.key);
      if (off === null) return;
      e.preventDefault();
      if (e.repeat) return;
      const midi = live.current.start + off;
      if (midi <= PIANO_HI) press(`k${e.code || e.key}`, midi);
    };
    const ku = (e: KeyboardEvent) => release(`k${e.code || e.key}`);
    const blur = () => {
      for (const s of [...sources.current.keys()]) if (s.startsWith('k')) release(s);
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('blur', blur);
    };
  }, [press, release, whites]);

  /** the computer key shown on a piano key (desktop) */
  const keyLabel = (midi: number) => {
    const off = midi - start;
    for (const [k, v] of Object.entries(PIANO_COMPUTER_KEYS)) if (v === off) return k.toUpperCase();
    return null;
  };

  const whiteW = 100 / whites;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Lower octave" title="Lower octave (Z)" disabled={start <= PIANO_LO} onClick={() => shift(-12)} className={roundBtn}>
            <ChevronLeft size={18} />
          </button>
          <p className="min-w-[88px] text-center font-mono text-[13px] text-ink-200" aria-live="polite">
            {noteName(keys[0]?.midi ?? start)}–{noteName(top)}
          </p>
          <button type="button" aria-label="Higher octave" title="Higher octave (X)" disabled={top >= PIANO_HI} onClick={() => shift(12)} className={roundBtn}>
            <ChevronRight size={18} />
          </button>
        </div>
        <button
          type="button"
          aria-pressed={sustain}
          onClick={() => setSustain((s) => !s)}
          className={cn(
            'focus-ring min-h-11 rounded-xl border px-4 text-[13px] font-medium transition-colors',
            sustain ? 'border-accent-500 bg-accent-700/40 text-ink-50' : 'border-ink-600 bg-ink-800 text-ink-200 hover:text-ink-50',
          )}
          style={{ touchAction: 'manipulation' }}
        >
          Sustain {sustain ? 'on' : 'off'}
        </button>
      </div>
      <div
        ref={box}
        role="group"
        aria-label={`Piano keys, ${noteName(keys[0]?.midi ?? start)} to ${noteName(top)}${touch ? '' : '. Play with the A to L keys and W E T Y U O P; Z and X change the octave'}`}
        className="relative max-h-[360px] min-h-[160px] w-full flex-1 overflow-hidden rounded-xl bg-[#1b1b20] select-none"
        style={{ touchAction: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        {keys
          .filter((k) => !k.black)
          .map((k) => (
            <PianoKeyEl key={k.midi} midi={k.midi} on={down.has(k.midi)} left={k.slot * whiteW} width={whiteW} black={false} label={keyLabel(k.midi)} touch={touch} />
          ))}
        {keys
          .filter((k) => k.black)
          .map((k) => (
            <PianoKeyEl key={k.midi} midi={k.midi} on={down.has(k.midi)} left={(k.slot + 1) * whiteW - whiteW * 0.31} width={whiteW * 0.62} black label={keyLabel(k.midi)} touch={touch} />
          ))}
      </div>
      <p className="text-center text-[12px] text-ink-300">
        {touch ? 'Tap the keys, or slide across them. Several fingers work too.' : 'Click the keys, or play with your keyboard: A S D F G H J K L for the white keys, W E T Y U O P for the black ones.'}
      </p>
    </div>
  );
}

const roundBtn = 'focus-ring flex h-11 w-11 items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-100 hover:bg-ink-700 disabled:opacity-35';

function PianoKeyEl({
  midi,
  on,
  left,
  width,
  black,
  label,
  touch,
}: {
  midi: number;
  on: boolean;
  left: number;
  width: number;
  black: boolean;
  label: string | null;
  touch: boolean;
}) {
  const isC = midi % 12 === 0;
  return (
    <button
      type="button"
      data-midi={midi}
      aria-label={noteName(midi)}
      // not a tab stop: the computer keyboard plays the piano (see the group's label); the pointer is handled around it
      className={cn(
        'focus-ring absolute top-0 flex flex-col items-center justify-end pb-2 transition-colors duration-75',
        // real piano colors in both the light and the dark look (the theme's ink colors swap between them)
        black
          ? cn('z-10 h-[60%] rounded-b-md border border-[#050507] shadow-[0_3px_4px_rgba(0,0,0,0.35)]', on ? 'bg-accent-600' : 'bg-[linear-gradient(#34343c,#101014)]')
          : cn('h-full rounded-b-lg border border-[#b9b4a8]', on ? 'bg-accent-300' : 'bg-[linear-gradient(#fbfaf6,#ece9e0)]'),
      )}
      style={{ left: `${left}%`, width: `${width}%`, touchAction: 'none' }}
      tabIndex={-1}
    >
      {!touch && label && <span className={cn('font-mono text-[11px]', black ? 'text-[#a9a9b3]' : 'text-[#8d897f]')}>{label}</span>}
      {!black && isC && <span className="mt-0.5 text-[11px] font-semibold text-[#5f5b52]">{noteName(midi)}</span>}
    </button>
  );
}
