/**
 * Home's picture: the first eight bars of the demo song (Bach's Prelude in C, the same notes as
 * "Play the demo") falling onto a keyboard, left hand amber and right hand blue like the Studio.
 * Drawn on a canvas; still when the visitor asks for less motion, paused when off screen.
 */
import { useEffect, useRef } from 'react';
import { bachPreludeDemo } from '../../lib/music/demo';

const LO = 57; // A3
const HI = 84; // C6
const BARS = 8;
const SECONDS_SHOWN = 2.4;
const STILL_AT = 2.9; // a moment with both hands down, for reduced motion
const LH = '#f5a524';
const RH = '#4f9dff';
const STAGE = '#0b0b0f';

const isBlack = (m: number) => [1, 3, 6, 8, 10].includes(m % 12);

interface Fall {
  midi: number;
  start: number;
  dur: number;
  left: boolean;
}

function preludeNotes(): { notes: Fall[]; loop: number } {
  const demo = bachPreludeDemo();
  const beat = 60 / demo.tempo.bpm;
  const loop = BARS * 4 * beat;
  const notes = demo.notes.filter((n) => n.start < loop && n.midi >= LO && n.midi <= HI).map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, left: n.hand === 'L' }));
  return { notes, loop };
}

function keyLayout(width: number) {
  const whites: number[] = [];
  for (let m = LO; m <= HI; m++) if (!isBlack(m)) whites.push(m);
  const ww = width / whites.length;
  const bw = ww * 0.6;
  const x = new Map<number, { x: number; w: number }>();
  whites.forEach((m, i) => x.set(m, { x: i * ww, w: ww }));
  for (let m = LO; m <= HI; m++) if (isBlack(m)) x.set(m, { x: x.get(m - 1)!.x + ww - bw / 2, w: bw });
  return { whites, ww, bw, x };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function draw(g: CanvasRenderingContext2D, w: number, h: number, t: number, notes: Fall[], loop: number) {
  const keysH = Math.round(h * 0.22);
  const rollH = h - keysH;
  const pps = rollH / SECONDS_SHOWN;
  const k = keyLayout(w);
  g.fillStyle = STAGE;
  g.fillRect(0, 0, w, h);

  // octave lines at each C, and a line at every bar
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (const m of k.whites) if (m % 12 === 0) g.fillRect(Math.round(k.x.get(m)!.x), 0, 1, rollH);
  const bar = loop / BARS;
  for (let b = Math.ceil(t / bar); b * bar < t + SECONDS_SHOWN; b++) g.fillRect(0, Math.round(rollH - (b * bar - t) * pps), w, 1);

  // falling notes (the loop repeats, so draw the next pass too)
  const down = new Map<number, boolean>();
  for (const pass of [0, loop]) {
    for (const n of notes) {
      const s = n.start + pass - t;
      if (s > SECONDS_SHOWN || s + n.dur < 0) continue;
      if (s <= 0) down.set(n.midi, n.left);
      const kx = k.x.get(n.midi)!;
      const inset = isBlack(n.midi) ? 1 : Math.max(2, k.ww * 0.12);
      const bottom = rollH - Math.max(0, s) * pps;
      const top = rollH - (s + n.dur) * pps;
      g.fillStyle = n.left ? LH : RH;
      roundRect(g, kx.x + inset, top, kx.w - inset * 2, Math.max(4, bottom - top - 1), Math.min(5, k.ww * 0.2));
      g.fill();
    }
  }

  // keyboard: ivory keys, ebony keys, a pressed key takes its hand's color
  g.fillStyle = '#1b1b20';
  g.fillRect(0, rollH, w, 3);
  for (const m of k.whites) {
    const { x, w: kw } = k.x.get(m)!;
    const hand = down.get(m);
    g.fillStyle = hand === undefined ? '#f3f0e8' : hand ? '#f8c66a' : '#8cc0ff';
    roundRect(g, x + 0.5, rollH + 3, kw - 1, keysH - 3, 3);
    g.fill();
  }
  for (let m = LO; m <= HI; m++) {
    if (!isBlack(m)) continue;
    const { x, w: kw } = k.x.get(m)!;
    const hand = down.get(m);
    g.fillStyle = hand === undefined ? '#17171b' : hand ? '#c27f0e' : '#2f6fc0';
    roundRect(g, x, rollH + 3, kw, keysH * 0.6, 2);
    g.fill();
  }
}

export function FallingNotes({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    const { notes, loop } = preludeNotes();
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let visible = true;
    let frame = 0;
    let w = 0;
    let h = 0;
    const t0 = performance.now();
    const paint = () => {
      const t = still ? STILL_AT : (STILL_AT + (performance.now() - t0) / 1000) % loop;
      g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      draw(g, w, h, t, notes, loop);
    };
    const tick = () => {
      frame = 0;
      paint();
      if (!still && visible && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const size = () => {
      w = c.clientWidth;
      h = c.clientHeight;
      c.width = Math.round(w * devicePixelRatio);
      c.height = Math.round(h * devicePixelRatio);
      paint();
    };
    const ro = new ResizeObserver(size);
    ro.observe(c);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    io.observe(c);
    const onVis = () => !document.hidden && start();
    document.addEventListener('visibilitychange', onVis);
    size();
    start();
    return () => {
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label="Notes of Bach's Prelude in C falling onto a piano keyboard: left hand in amber, right hand in blue"
      className={className}
    />
  );
}
