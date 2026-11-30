/**
 * The guitar in "Play a game while you wait": free play, no score. A fretboard (high e on top, as in
 * tab and the Guitar view): tap a fret to pluck that string there, slide across the strings to strum,
 * the column on the left plays the open strings. Chord buttons strum an open chord (keys 1-8 too),
 * and the four sounds of the Guitar view (Acoustic, Clean, Crunch, Distorted).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { CHORDS, clampFretStart, FRET_DOTS, fretsFor, GUITAR_MAX_FRET, GUITAR_STRING_NAMES, guitarMidi, noteName, OPEN_COL_PX, strum, type Chord } from '../../lib/games/instruments';
import { createGuitarAudio, type GuitarAudio } from '../../lib/games/instrumentAudio';
import { GUITAR_SOUND_OPTIONS } from '../../lib/guitar/soundNames';
import type { GuitarSound } from '../../lib/guitar/types';
import { cn } from '../ui';

const SOUND_KEY = 'piano2vision-game-guitar-sound';

function loadSound(): GuitarSound {
  try {
    const v = localStorage.getItem(SOUND_KEY);
    return GUITAR_SOUND_OPTIONS.some((o) => o.value === v) ? (v as GuitarSound) : 'clean';
  } catch {
    return 'clean';
  }
}

export function MiniGuitar({ muted, touch, held }: { muted: boolean; touch: boolean; held: boolean }) {
  const [sound, setSound] = useState<GuitarSound>(loadSound);
  const audio = useRef<GuitarAudio | null>(null);
  if (!audio.current) audio.current = createGuitarAudio(muted, sound);
  useEffect(() => {
    const a = audio.current;
    return () => a?.close();
  }, []);
  useEffect(() => audio.current?.setMuted(muted), [muted]);
  const pickSound = (s: GuitarSound) => {
    setSound(s);
    audio.current?.setSound(s);
    audio.current?.unlock();
    try {
      localStorage.setItem(SOUND_KEY, s);
    } catch {
      /* not kept */
    }
  };

  const board = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(5);
  const [first, setFirst] = useState(1);
  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const fit = () => {
      const n = fretsFor(el.getBoundingClientRect().width);
      setCount(n);
      setFirst((f) => clampFretStart(f, n));
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  const frets = Array.from({ length: count }, (_, i) => first + i);
  const shift = (d: number) => setFirst((f) => clampFretStart(f + d, count));

  /** the spots that just sounded (they light up for a moment) */
  const [lit, setLit] = useState<ReadonlyMap<string, number>>(new Map());
  const litTimer = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = litTimer.current;
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);
  const light = (key: string, delayMs = 0) => {
    const on = () => {
      setLit((m) => new Map(m).set(key, Date.now()));
      clearTimeout(litTimer.current.get(key));
      litTimer.current.set(
        key,
        setTimeout(() => {
          setLit((m) => {
            const n = new Map(m);
            n.delete(key);
            return n;
          });
        }, 260),
      );
    };
    if (delayMs > 0) setTimeout(on, delayMs);
    else on();
  };

  const pluck = useCallback((string: number, fret: number, delay = 0) => {
    audio.current?.pluck(string, fret, 0.85, delay);
    light(`${string}:${fret}`, delay * 1000);
  }, []);
  const playChord = useCallback(
    (c: Chord) => {
      if (held) return;
      for (const n of strum(c)) pluck(n.string, n.fret, n.delay);
    },
    [held, pluck],
  );

  // pointers: the spot under each finger plays; sliding into another spot plays it (a strum)
  /** each pointer that went down on the board, and the spot it is on (null: between spots / off the board) */
  const at = useRef(new Map<number, string | null>());
  const spotAt = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-spot]');
    return el && board.current?.contains(el) ? el.dataset.spot! : null;
  };
  const hit = (id: number, spot: string | null) => {
    if (at.current.get(id) === spot) return;
    at.current.set(id, spot);
    if (spot === null) return;
    const [s, f] = spot.split(':').map(Number);
    pluck(s, f);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (held || e.button > 0) return;
    e.preventDefault();
    audio.current?.unlock();
    hit(e.pointerId, spotAt(e.clientX, e.clientY));
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!at.current.has(e.pointerId)) return;
    hit(e.pointerId, spotAt(e.clientX, e.clientY));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    at.current.delete(e.pointerId);
  };

  // keys 1-8 strum the chords
  const live = useRef({ playChord, held });
  live.current = { playChord, held };
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || live.current.held) return;
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      const i = Number(e.key) - 1;
      if (Number.isInteger(i) && i >= 0 && i < CHORDS.length) {
        e.preventDefault();
        audio.current?.unlock();
        live.current.playChord(CHORDS[i]);
      }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, []);

  const cols = `${OPEN_COL_PX}px repeat(${count}, minmax(0, 1fr))`;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div role="radiogroup" aria-label="Guitar sound" className="flex flex-wrap gap-1.5">
        {GUITAR_SOUND_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={sound === o.value}
            title={o.hint}
            onClick={() => pickSound(o.value)}
            className={cn(
              'focus-ring min-h-10 rounded-xl border px-3 text-[13px] font-medium transition-colors',
              sound === o.value ? 'border-accent-500 bg-accent-700/40 text-ink-50' : 'border-ink-600 bg-ink-800 text-ink-200 hover:text-ink-50',
            )}
            style={{ touchAction: 'manipulation' }}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1">
        <button type="button" aria-label="Lower frets" disabled={first <= 1} onClick={() => shift(-Math.max(1, count - 1))} className={roundBtn}>
          <ChevronLeft size={18} />
        </button>
        <p className="min-w-[104px] text-center font-mono text-[13px] text-ink-200" aria-live="polite">
          Frets {first}–{first + count - 1}
        </p>
        <button type="button" aria-label="Higher frets" disabled={first + count - 1 >= GUITAR_MAX_FRET} onClick={() => shift(Math.max(1, count - 1))} className={roundBtn}>
          <ChevronRight size={18} />
        </button>
      </div>

      <div
        ref={board}
        role="group"
        aria-label={`Fretboard, frets ${first} to ${first + count - 1}. Tap a fret to play it, slide across the strings to strum.`}
        className="relative max-h-[340px] min-h-[200px] flex-1 overflow-hidden rounded-xl select-none"
        style={{ touchAction: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', background: 'linear-gradient(#3a2618, #2c1c12)' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="grid h-full" style={{ gridTemplateColumns: cols, gridTemplateRows: 'repeat(6, minmax(0, 1fr)) 22px' }}>
          {[1, 2, 3, 4, 5, 6].map((s) => (
            <Row key={s} string={s} frets={frets} lit={lit} />
          ))}
          {/* fret numbers and dots under the board */}
          <div className="bg-[#17100a]" />
          {frets.map((f) => (
            <div key={f} className="flex items-center justify-center gap-1 bg-[#17100a] font-mono text-[11px] text-[#c9c1b0]">
              {f}
              {FRET_DOTS.includes(f) && <span className="h-1.5 w-1.5 rounded-full bg-[#c9c1b0]" />}
              {f === 12 && <span className="h-1.5 w-1.5 rounded-full bg-[#c9c1b0]" />}
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
        {CHORDS.map((c, i) => (
          <button
            key={c.name}
            type="button"
            onPointerDown={(e) => {
              if (e.button > 0) return;
              e.preventDefault();
              audio.current?.unlock();
              playChord(c);
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
                e.preventDefault();
                e.stopPropagation();
                audio.current?.unlock();
                playChord(c);
              }
            }}
            aria-label={`Strum ${c.name}`}
            className="focus-ring flex min-h-12 flex-col items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-50 active:bg-accent-700"
            style={{ touchAction: 'manipulation' }}
          >
            <span className="text-[15px] font-semibold">{c.name}</span>
            {!touch && <span className="font-mono text-[10px] text-ink-300">{i + 1}</span>}
          </button>
        ))}
      </div>
      <p className="text-center text-[12px] text-ink-300">
        {touch ? 'Tap a fret to play it, slide across the strings to strum, or tap a chord.' : 'Click a fret, drag across the strings to strum, or press 1–8 for the chords.'}
      </p>
    </div>
  );
}

const roundBtn = 'focus-ring flex h-11 w-11 items-center justify-center rounded-xl border border-ink-600 bg-ink-800 text-ink-100 hover:bg-ink-700 disabled:opacity-35';

/** one string: the open column, then the frets shown */
function Row({ string, frets, lit }: { string: number; frets: number[]; lit: ReadonlyMap<string, number> }) {
  // thicker strings lower down (the low E at the bottom)
  const thick = 1 + (string - 1) * 0.45;
  const line = (on: boolean) => (
    <span
      className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2"
      style={{ height: `${thick + (on ? 1 : 0)}px`, background: on ? '#f5c46b' : 'linear-gradient(#e6e2d8, #a8a397)', boxShadow: on ? '0 0 8px #f5a524' : undefined }}
    />
  );
  const spot = (fret: number) => `${string}:${fret}`;
  return (
    <>
      <div data-spot={spot(0)} aria-label={`${GUITAR_STRING_NAMES[string - 1]} string, open (${noteName(guitarMidi(string, 0))})`} role="img" className="relative flex items-center border-r-4 border-[#d8d2c2] bg-[#1d130c]">
        {line(lit.has(spot(0)))}
        <span className="relative z-10 ml-1.5 rounded bg-[#1d130c]/80 px-1 font-mono text-[12px] font-semibold text-[#efe9dc]">{GUITAR_STRING_NAMES[string - 1]}</span>
      </div>
      {frets.map((f) => {
        const on = lit.has(spot(f));
        return (
          <div key={f} data-spot={spot(f)} role="img" aria-label={`${GUITAR_STRING_NAMES[string - 1]} string, fret ${f} (${noteName(guitarMidi(string, f))})`} className="relative flex items-center justify-center border-r-2 border-[#9a958a]">
            {line(on)}
            {/* the board's dots, between the 3rd and 4th string (12: two) */}
            {((string === 3 && FRET_DOTS.includes(f) && f !== 12) || ((string === 2 || string === 4) && f === 12)) && (
              <span className="pointer-events-none absolute top-full z-[1] h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-[#e9e4d6]/70" />
            )}
            {on && (
              <span className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full bg-accent-500 font-mono text-[11px] font-semibold text-white shadow-[0_0_10px_rgba(109,140,255,0.8)]">{f}</span>
            )}
          </div>
        );
      })}
    </>
  );
}
