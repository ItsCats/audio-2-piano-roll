/**
 * The Studio's Guitar view on the audio clock: a tilted 3D guitar neck with a slim tab on top
 * (lib/render/guitar/neckView.ts), or, as picked in the panel or when the browser has no 3D, a big printed-style
 * tab with an upright guitar beside it (cleanTab.ts); a switch for hearing the recording or the guitar sound, dragging sideways to move through the song, and tapping a note to fix it (another
 * string for the same pitch, or delete it). Loaded with the Guitar code only when a song has a guitar part.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Guitar, Headphones, ListMusic, X, Trash2 } from 'lucide-react';
import { CleanTabRenderer, type GuitarRenderer } from '../../../lib/render/guitar/cleanTab';
import { NeckRenderer } from '../../../lib/render/guitar/neckView';
import { activePart } from '../../../lib/guitar/sanitize';
import { alternatives, withHeard } from '../../../lib/guitar/convert';
import { noteBefore, playedAs, reachedFrom } from '../../../lib/guitar/playing';
import { editActivePart } from './guitarEdit';
import { assignFingers } from '../../../lib/guitar/fingering';
import { STANDARD_TUNING, STRING_COLORS, STRING_LONG_NAMES, STRING_NAMES } from '../../../lib/guitar/tuning';
import { stringNames } from '../../../lib/guitar/importTab';
import type { GuitarNote, GuitarPart, NoteFrom } from '../../../lib/guitar/types';
import { useStudio } from '../../../state/studioStore';
import { useTransport } from '../../../state/transportStore';
import { useGuitarUi } from '../../../state/guitarUi';
import { getPlayer } from '../../../state/playback';
import { useStageFullscreen } from '../../../state/fullscreenStore';
import { cn } from '../../ui';

function FixSheet({ part, note, onClose }: { part: GuitarPart; note: GuitarNote; onClose: () => void }) {
  const alts = alternatives(part, note, 24);
  // the strings' names: standard ("high E" … "low E"), or another tuning's open notes
  const standard = part.tuning.length === 6 && part.tuning.every((m, i) => m === STANDARD_TUNING[i]);
  const own = stringNames(part.tuning);
  const longName = (s: number) => (standard ? STRING_LONG_NAMES[s - 1] : own[s - 1]);
  const shortName = (s: number) => (standard ? STRING_NAMES[s - 1] : own[s - 1]);
  const move = (string: number, fret: number) => {
    editActivePart((p) => ({
      ...p,
      edited: true,
      notes: assignFingers(p.notes.map((n) => (n.id === note.id ? { ...withHeard(p, n, string, fret), fixed: true as const } : n))),
    }));
  };
  const remove = () => {
    editActivePart((p) => ({ ...p, edited: true, notes: p.notes.filter((n) => n.id !== note.id) }));
    onClose();
  };
  // how it is played: joined to the note before on its string, when there is one
  const before = noteBefore(part.notes, note);
  const now = reachedFrom(part.notes).get(note.id)?.how ?? null;
  const ways: [NoteFrom | null, string][] = [[null, 'Picked'], ...(before && before.fret !== note.fret ? ([before.fret < note.fret ? ['hammer', 'Hammer-on'] : ['pull', 'Pull-off'], ['slide', 'Slide']] as [NoteFrom, string][]) : []), ['tap', 'Tap']];
  const play = (change: (n: GuitarNote) => GuitarNote) => editActivePart((p) => ({ ...p, edited: true, notes: p.notes.map((n) => (n.id === note.id ? change(n) : n)) }));
  return (
    <div
      role="dialog"
      aria-label="Fix this note"
      data-testid="guitar-fix"
      className="absolute inset-x-2 bottom-[calc(var(--fs-bottom,0px)+0.5rem)] z-10 max-h-[calc(100%-var(--fs-bottom,0px)-1rem)] overflow-y-auto rounded-xl border border-ink-700 bg-ink-850/95 p-3 shadow-2xl backdrop-blur sm:inset-x-auto sm:right-3 sm:w-[360px]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold text-ink-50">
            {note.fret === 0 ? `Open ${longName(note.string)} string` : `Fret ${note.fret} on the ${longName(note.string)} string`}
          </p>
          <p className="text-[12px] text-ink-300">Wrong string? Pick where you’d play it.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="focus-ring -m-1 flex h-9 w-9 items-center justify-center rounded-lg text-ink-300 hover:text-ink-50">
          <X size={18} />
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {alts.map((a) => {
          const on = a.string === note.string;
          const col = STRING_COLORS[a.string - 1] ?? STRING_COLORS[STRING_COLORS.length - 1];
          return (
            <button
              key={a.string}
              type="button"
              aria-pressed={on}
              onClick={() => move(a.string, a.fret)}
              className={cn('focus-ring flex h-11 min-w-[58px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[14px] font-bold', on ? 'border-white' : 'border-ink-700 hover:border-ink-500')}
              style={{ background: on ? col.fill : 'transparent', color: on ? col.ink : col.fill }}
              title={`${longName(a.string)} string, fret ${a.fret}`}
            >
              <span className="text-[12px] font-semibold opacity-80">{shortName(a.string)}</span>
              {a.fret}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="How it is played" data-testid="guitar-played">
        {ways.map(([from, label]) => (
          <button
            key={label}
            type="button"
            aria-pressed={now === from}
            onClick={() => play((n) => playedAs(n, from))}
            className={cn('focus-ring h-9 rounded-lg border px-2.5 text-[12.5px] font-medium', now === from ? 'border-white bg-ink-700 text-ink-50' : 'border-ink-700 text-ink-200 hover:border-ink-500')}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={!!note.vibrato}
          onClick={() => play(({ vibrato, ...n }) => (vibrato ? n : { ...n, vibrato: true }))}
          className={cn('focus-ring h-9 rounded-lg border px-2.5 text-[12.5px] font-medium', note.vibrato ? 'border-white bg-ink-700 text-ink-50' : 'border-ink-700 text-ink-200 hover:border-ink-500')}
        >
          Vibrato
        </button>
      </div>
      <div className="mt-2.5 flex justify-between">
        <button type="button" onClick={remove} className="focus-ring flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-bad hover:bg-bad/10">
          <Trash2 size={14} /> Delete note
        </button>
        {note.fixed && <span className="self-center text-[11.5px] text-ink-400">Fixed by you</span>}
      </div>
    </div>
  );
}

/** On the stage, for songs with their recording: hear it, its guitar on its own, or the tab's notes ("Both" is in the Sound tab). */
function SourceSwitch({ paper, songId }: { paper: boolean; songId: string }) {
  const { source: chosen, set, trackOf } = useGuitarUi();
  const hasTrack = trackOf === songId;
  const source = chosen === 'track' && !hasTrack ? 'original' : chosen;
  return (
    <div
      role="radiogroup"
      aria-label="What plays"
      data-testid="guitar-source"
      className={cn('absolute bottom-[calc(var(--fs-bottom,0px)+0.75rem)] left-3 z-[5] flex rounded-full p-1', paper ? 'bg-[#1b1b1f]/90' : 'bg-[#0c0416]/80')}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {(
        [
          ['original', 'Original', Headphones],
          ['track', 'Just guitar', Guitar],
          ['guitar', 'Tab notes', ListMusic],
        ] as const
      )
        .filter(([value]) => value !== 'track' || hasTrack)
        .map(([value, label, Icon]) => {
          const on = source === value || (source === 'both' && value !== 'track');
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => set({ source: value })}
              className={cn('focus-ring flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold', on ? 'bg-[#ffb22e] text-[#2a1400]' : 'text-[#e6d8f5] hover:text-white')}
            >
              <Icon size={15} /> {label}
            </button>
          );
        })}
    </div>
  );
}

export function GuitarView() {
  const containerRef = useRef<HTMLDivElement>(null);
  /** the canvas on top: the whole printed tab, or the neck look's tab and numbers (it takes the taps) */
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** the 3D neck, under it */
  const glRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<GuitarRenderer | null>(null);
  const dirty = useRef(true);
  const nowRef = useRef<HTMLParagraphElement>(null);
  const song = useStudio((s) => s.song);
  const part = useMemo(() => activePart(song?.guitar), [song?.guitar]);
  const { lowOnTop, coach, zoom, selected, select, look: wanted } = useGuitarUi();
  /** the browser can't draw 3D (or stopped): the printed tab instead */
  const [no3d, setNo3d] = useState(false);
  const look = no3d ? 'tab' : wanted;
  const loop = useTransport((s) => (s.loopEnabled ? s.loop : null));
  const fullscreen = useStageFullscreen((s) => s.mode !== 'off');
  const [size, setSize] = useState({ w: 0, h: 0 });

  // (a canvas keeps the kind of its first context, so each look has its own canvases: see their keys below)
  useEffect(() => {
    const gl = glRef.current;
    let made: GuitarRenderer | null = null;
    try {
      made = look === 'neck' && gl ? new NeckRenderer(gl, canvasRef.current!) : new CleanTabRenderer(canvasRef.current!);
    } catch {
      setNo3d(true);
      return;
    }
    const lost = (e: Event) => {
      e.preventDefault();
      if (rendererRef.current === made) setNo3d(true);
    };
    gl?.addEventListener('webglcontextlost', lost);
    rendererRef.current = made;
    return () => {
      gl?.removeEventListener('webglcontextlost', lost);
      rendererRef.current = null;
      made?.dispose();
    };
  }, [look]);

  useEffect(() => {
    if (!song || !part) return;
    const standard = part.tuning.length === 6 && part.tuning.every((m, i) => m === STANDARD_TUNING[i]);
    rendererRef.current?.setPart({ notes: part.notes, tempo: song.tempo, duration: song.duration, strings: part.tuning.length, capo: part.capo, ...(standard ? {} : { names: stringNames(part.tuning) }) });
    dirty.current = true;
  }, [part, song?.tempo, song?.duration, look]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    dirty.current = true;
  }, [lowOnTop, coach, zoom, selected, loop]);

  // a note that went away (deleted, undone) is no longer selected
  useEffect(() => {
    if (selected !== null && !part?.notes.some((n) => n.id === selected)) select(null);
  }, [part, selected, select]);
  useEffect(() => () => select(null), [song?.id, select]);

  useEffect(() => {
    const el = containerRef.current!;
    const ro = new ResizeObserver(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const r = el.getBoundingClientRect();
      const dpr = Math.min(fullscreen ? 3 : 2, window.devicePixelRatio || 1);
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      rendererRef.current?.resize(r.width, r.height, dpr);
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
      dirty.current = true;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreen, look]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const redraw = () => (dirty.current = true);
    c.addEventListener('contextrestored', redraw);
    return () => c.removeEventListener('contextrestored', redraw);
  }, [look]);

  // render loop on the audio clock
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const player = getPlayer();
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const r = rendererRef.current;
      if (!r) return;
      const t = player.getVisualTime();
      if (!player.isPlaying && !dirty.current && t === last) return;
      last = t;
      dirty.current = false;
      const ui = useGuitarUi.getState();
      const tr = useTransport.getState();
      r.render({ time: t, selected: ui.selected, lowOnTop: ui.lowOnTop, guitar: ui.coach, zoom: ui.zoom, loop: tr.loopEnabled ? tr.loop : null });
      // where the playhead, the staff and the guitar are (CSS px), for the tests and the full-screen stage
      const L = r.layout;
      const geo = `${Math.round(L.hitX)},${Math.round(L.pps * 100) / 100},${Math.round(L.staff.y)},${Math.round(L.lineGap * 100) / 100},${L.kind},${L.guitar ? Math.round(L.guitar.x) : -1}`;
      const c = canvasRef.current;
      if (c && c.dataset.layout !== geo) c.dataset.layout = geo;
      const say = nowRef.current;
      if (say && say.textContent !== r.caption) say.textContent = r.caption;
    };
    raf = requestAnimationFrame(frame);
    const unsub = player.subscribe(() => (dirty.current = true));
    return () => {
      cancelAnimationFrame(raf);
      unsub();
    };
  }, []);

  // drag sideways to move through the song; a tap picks a note (or clears the pick)
  const drag = useRef<{ x0: number; y0: number; t0: number; moved: boolean; id: number } | null>(null);
  const local = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const stateNow = () => {
    const ui = useGuitarUi.getState();
    return { time: getPlayer().getVisualTime(), selected: ui.selected, lowOnTop: ui.lowOnTop, guitar: ui.coach, zoom: ui.zoom, loop: null };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    drag.current = { x0: x, y0: y, t0: getPlayer().getTime(), moved: false, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const r = rendererRef.current;
    if (!d || d.id !== e.pointerId || !r) return;
    const { x } = local(e);
    if (!d.moved && Math.abs(x - d.x0) < 8) return;
    d.moved = true;
    const pps = r.layout.pps;
    getPlayer().seek(Math.max(0, d.t0 - (x - d.x0) / pps));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || d.moved) return;
    const { x, y } = local(e);
    const id = rendererRef.current?.hitTest(x, y, stateNow()) ?? null;
    if (id !== null || selected !== null) e.preventDefault(); // used here: not a tap for the full-screen controls (FullscreenStage.tsx)
    select(id);
    dirty.current = true;
  };

  const sel = selected !== null ? part?.notes.find((n) => n.id === selected) : undefined;
  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden"
      style={{ background: look === 'neck' ? 'linear-gradient(#1d0e30, #0c0416 35%, #2a1240 75%, #3a1a4c)' : '#f7f5f0' }}
      data-testid="guitar-view"
      data-look={look}
      data-size={`${size.w}x${size.h}`}
    >
      {look === 'neck' && <canvas key="gl" ref={glRef} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" data-testid="guitar-neck" />}
      <canvas
        key={look}
        ref={canvasRef}
        data-testid="guitar-canvas"
        className="relative block touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        aria-label={`${look === 'neck' ? 'A guitar neck with the notes lit up, and the tab above it.' : 'Guitar tab with a guitar beside it.'} Drag sideways to move through the song, tap a note to fix it.`}
        role="img"
      />
      <p ref={nowRef} className="sr-only" aria-live="polite" data-testid="guitar-now" />
      {song?.hasAudio && !sel && <SourceSwitch paper={look === 'tab'} songId={song.id} />}
      {part && sel && <FixSheet key={sel.id} part={part} note={sel} onClose={() => select(null)} />}
    </div>
  );
}
