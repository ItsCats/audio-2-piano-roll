/**
 * The Guitar view (mockup C): a sideways tab roll (one lane per string, high e on top as in tab; notes
 * move right to left onto the hit line, each with its fret number in a colored head and a tail as long as
 * it rings) and the hand coach under it ("Now" / "Next" fretboard diagrams with plain sentences).
 * Canvas 2D on the audio clock like the piano roll, which is not touched. Layout adapts to the stage:
 * phones held upright (roll above, two coach cards below), phones held sideways (one coach card on the
 * left), and wider screens (three cards). Everything is drawn in CSS pixels.
 */
import type { TempoInfo } from '../../music/types';
import type { GuitarNote } from '../../guitar/types';
import { STRING_COLORS, STRING_LONG_NAMES, STRING_NAMES, UNSURE_CONF, ordinal } from '../../guitar/tuning';

export interface TabRollPart {
  notes: readonly GuitarNote[];
  tempo: TempoInfo;
  duration: number;
  strings: number;
}

export interface TabRollState {
  /** song time at the hit line */
  time: number;
  selected: number | null;
  lowOnTop: boolean;
  coach: boolean;
  zoom: number;
  loop: { start: number; end: number } | null;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TabRollLayout {
  kind: 'portrait' | 'side' | 'wide';
  roll: Rect;
  /** lane area inside the roll (below the bar-number strip) */
  lanes: Rect;
  laneH: number;
  gutter: number;
  hitX: number;
  /** CSS px per second */
  pps: number;
  coach: Rect | null;
  /** coach cards (Now, Next, After that) */
  cards: Rect[];
}

interface Cluster {
  start: number;
  end: number;
  notes: GuitarNote[];
}

const FONT = 'Inter Variable, Inter, system-ui, -apple-system, sans-serif';
const MONO = 'JetBrains Mono, ui-monospace, monospace';
const C = {
  bg: '#08080b',
  laneA: '#0d0d12',
  laneB: '#0a0a0e',
  header: '#0b0b0f',
  beat: '#1c1c24',
  bar: '#3a3a46',
  barText: '#7a7a8a',
  card: '#111116',
  cardLine: '#1f1f27',
  title: '#8b8b9b',
  text: '#dcdce4',
  dim: '#8b8b9b',
  fret: '#4a4a57',
  board: '#15151b',
  hit: '#f1f1f5',
};

export class TabRollRenderer {
  private ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private part: TabRollPart = { notes: [], tempo: { bpm: 120, beats: [], beatsPerBar: 4, downbeatIndex: 0, confidence: 0, source: 'estimated' }, duration: 0, strings: 6 };
  private clusters: Cluster[] = [];
  layout: TabRollLayout = this.computeLayout(false);

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No 2D canvas');
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.w = Math.max(1, cssW);
    this.h = Math.max(1, cssH);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
  }

  setPart(part: TabRollPart): void {
    this.part = part;
    const sorted = [...part.notes].sort((a, b) => a.start - b.start || a.string - b.string);
    const clusters: Cluster[] = [];
    for (const n of sorted) {
      const last = clusters[clusters.length - 1];
      if (last && n.start - last.start <= 0.035) {
        last.notes.push(n);
        last.end = Math.max(last.end, n.start + n.dur);
      } else clusters.push({ start: n.start, end: n.start + n.dur, notes: [n] });
    }
    this.clusters = clusters;
  }

  /** Where everything goes for this stage size. */
  computeLayout(coach: boolean, zoom = 1): TabRollLayout {
    const W = this.w;
    const H = this.h;
    // a phone held sideways: a wide, short stage (a phone held upright gives a stage about as wide as tall)
    const side = W > H * 1.35 && H < 520;
    const portrait = !side && W < 760;
    let roll: Rect;
    let coachRect: Rect | null = null;
    const cards: Rect[] = [];
    if (!coach) roll = { x: 0, y: 0, w: W, h: H };
    else if (side) {
      const cw = Math.min(170, Math.max(130, W * 0.2));
      coachRect = { x: 0, y: 0, w: cw, h: H };
      roll = { x: cw, y: 0, w: W - cw, h: H };
      cards.push({ x: 6, y: 6, w: cw - 12, h: H - 12 });
    } else if (portrait) {
      const rh = Math.round(Math.max(H * 0.54, Math.min(H - 170, 250)));
      roll = { x: 0, y: 0, w: W, h: rh };
      coachRect = { x: 0, y: rh, w: W, h: H - rh };
      const gap = 8;
      const cw = (W - 16 - gap) / 2;
      const ch = Math.max(0, H - rh - 14);
      cards.push({ x: 8, y: rh + 7, w: cw, h: ch }, { x: 8 + cw + gap, y: rh + 7, w: cw, h: ch });
    } else {
      const rh = Math.round(H * 0.6);
      roll = { x: 0, y: 0, w: W, h: rh };
      coachRect = { x: 0, y: rh, w: W, h: H - rh };
      const n = W >= 1100 ? 3 : 2;
      const gap = 12;
      const cw = Math.min(300, (W - 32 - gap * (n - 1)) / n);
      const ch = Math.max(0, H - rh - 24);
      for (let i = 0; i < n; i++) cards.push({ x: 16 + i * (cw + gap), y: rh + 12, w: cw, h: ch });
    }
    const header = 22;
    const lanes = { x: roll.x, y: roll.y + header, w: roll.w, h: Math.max(60, roll.h - header - 6) };
    const laneH = lanes.h / this.part.strings;
    const gutter = laneH >= 36 ? 30 : 24;
    const hitX = roll.x + gutter + Math.max(48, Math.min(170, roll.w * 0.15));
    const pps = Math.max(80, Math.min(320, laneH * 3.4)) * zoom;
    return { kind: !coach ? (portrait ? 'portrait' : side ? 'side' : 'wide') : side ? 'side' : portrait ? 'portrait' : 'wide', roll, lanes, laneH, gutter, hitX, pps, coach: coachRect, cards };
  }

  private laneOf(string: number, lowOnTop: boolean): number {
    return lowOnTop ? this.part.strings - string : string - 1;
  }

  /** Geometry of a note's head and tail (CSS px). */
  private noteBox(n: GuitarNote, st: TabRollState, L: TabRollLayout, fs: number, measure: (s: string) => number) {
    const lane = this.laneOf(n.string, st.lowOnTop);
    const cy = L.lanes.y + (lane + 0.5) * L.laneH;
    const gh = L.laneH * 0.74;
    const x0 = L.hitX + (n.start - st.time) * L.pps;
    const x1 = L.hitX + (n.start + n.dur - st.time) * L.pps - 2;
    const head = Math.max(gh, measure(String(n.fret)) + fs * 0.55);
    return { cy, gh, x0, x1, head };
  }

  /** The note under a point (CSS px), or null. */
  hitTest(x: number, y: number, st: TabRollState): number | null {
    const L = this.computeLayout(st.coach, st.zoom);
    if (x < L.roll.x + L.gutter || y < L.lanes.y || y > L.lanes.y + L.lanes.h || x > L.roll.x + L.roll.w) return null;
    const fs = this.fretFont(L);
    this.ctx.font = `800 ${fs}px ${FONT}`;
    const measure = (s: string) => this.ctx.measureText(s).width;
    let best: { id: number; d: number } | null = null;
    for (const n of this.part.notes) {
      const b = this.noteBox(n, st, L, fs, measure);
      if (Math.abs(y - b.cy) > L.laneH / 2) continue;
      const right = Math.max(b.x0 + b.head, b.x1);
      if (x < b.x0 - 4 || x > right + 4) continue;
      // prefer the note whose head is nearest
      const d = Math.abs(x - (b.x0 + b.head / 2));
      if (!best || d < best.d) best = { id: n.id, d };
    }
    return best?.id ?? null;
  }

  private fretFont(L: TabRollLayout): number {
    return Math.round(Math.max(13, Math.min(30, L.laneH * 0.52)));
  }

  render(st: TabRollState): void {
    const ctx = this.ctx;
    const L = this.computeLayout(st.coach, st.zoom);
    this.layout = L;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, this.w, this.h);
    this.drawRoll(st, L);
    if (L.coach) this.drawCoach(st, L);
  }

  private drawRoll(st: TabRollState, L: TabRollLayout): void {
    const ctx = this.ctx;
    const { roll, lanes, laneH, hitX, pps } = L;
    const n = this.part.strings;
    ctx.save();
    ctx.beginPath();
    ctx.rect(roll.x, roll.y, roll.w, roll.h);
    ctx.clip();
    // header strip and lanes
    ctx.fillStyle = C.header;
    ctx.fillRect(roll.x, roll.y, roll.w, lanes.y - roll.y);
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i % 2 ? C.laneB : C.laneA;
      ctx.fillRect(roll.x, lanes.y + i * laneH, roll.w, laneH);
    }
    for (let s = 1; s <= n; s++) {
      const lane = this.laneOf(s, st.lowOnTop);
      const y = lanes.y + (lane + 0.5) * laneH;
      ctx.strokeStyle = STRING_COLORS[s - 1]?.fill ?? '#888';
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 0.8 + (s - 1) * 0.3;
      ctx.beginPath();
      ctx.moveTo(roll.x, y);
      ctx.lineTo(roll.x + roll.w, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const tLeft = st.time - (hitX - roll.x) / pps;
    const tRight = st.time + (roll.x + roll.w - hitX) / pps;
    const X = (t: number) => hitX + (t - st.time) * pps;
    // loop
    if (st.loop && st.loop.end > st.loop.start) {
      ctx.fillStyle = 'rgba(109,140,255,0.10)';
      const a = Math.max(roll.x, X(st.loop.start));
      const b = Math.min(roll.x + roll.w, X(st.loop.end));
      if (b > a) ctx.fillRect(a, lanes.y, b - a, lanes.h);
    }
    // beats and bars
    const { beats, beatsPerBar, downbeatIndex } = this.part.tempo;
    ctx.font = `500 11px ${MONO}`;
    ctx.textBaseline = 'middle';
    for (let i = 0; i < beats.length; i++) {
      const t = beats[i];
      if (t < tLeft - 1 || t > tRight + 1) continue;
      const k = i - downbeatIndex;
      const bar = beatsPerBar > 0 && k % beatsPerBar === 0;
      const x = Math.round(X(t)) + 0.5;
      ctx.strokeStyle = bar ? C.bar : C.beat;
      ctx.lineWidth = bar ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(x, lanes.y);
      ctx.lineTo(x, lanes.y + lanes.h);
      ctx.stroke();
      if (bar && k >= 0) {
        ctx.fillStyle = C.barText;
        ctx.fillText(String(k / beatsPerBar + 1), x + 4, roll.y + 11);
      }
    }
    // notes
    const fs = this.fretFont(L);
    ctx.font = `800 ${fs}px ${FONT}`;
    const widths = new Map<string, number>();
    const measure = (s: string) => {
      let w = widths.get(s);
      if (w === undefined) widths.set(s, (w = ctx.measureText(s).width));
      return w;
    };
    const visible = this.part.notes.filter((nt) => nt.start <= tRight && nt.start + nt.dur >= tLeft - 0.2);
    // tails first, then heads, so a long tail never hides a later head
    for (const nt of visible) {
      const b = this.noteBox(nt, st, L, fs, measure);
      const col = STRING_COLORS[nt.string - 1] ?? STRING_COLORS[0];
      const len = Math.max(b.head, b.x1 - b.x0);
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = col.fill;
      roundRect(ctx, b.x0, b.cy - b.gh / 2, len, b.gh, b.gh * 0.28);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const nt of visible) {
      const b = this.noteBox(nt, st, L, fs, measure);
      const col = STRING_COLORS[nt.string - 1] ?? STRING_COLORS[0];
      const sounding = nt.start <= st.time && st.time < nt.start + nt.dur;
      if (sounding) {
        ctx.fillStyle = col.fill;
        ctx.globalAlpha = 0.3;
        roundRect(ctx, b.x0 - 4, b.cy - b.gh / 2 - 4, b.head + 8, b.gh + 8, b.gh * 0.34);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = col.fill;
      roundRect(ctx, b.x0, b.cy - b.gh / 2, b.head, b.gh, b.gh * 0.28);
      ctx.fill();
      if (nt.conf !== undefined && nt.conf < UNSURE_CONF) {
        // the model was unsure: a dotted outline says "check this note"
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        roundRect(ctx, b.x0 - 1, b.cy - b.gh / 2 - 1, b.head + 2, b.gh + 2, b.gh * 0.3);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (st.selected === nt.id) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        roundRect(ctx, b.x0 - 3, b.cy - b.gh / 2 - 3, b.head + 6, b.gh + 6, b.gh * 0.32);
        ctx.stroke();
      }
      ctx.fillStyle = col.ink;
      ctx.fillText(String(nt.fret), b.x0 + b.head / 2, b.cy + fs * 0.04);
    }
    // the past is dimmed
    const grad = ctx.createLinearGradient(roll.x, 0, hitX, 0);
    grad.addColorStop(0, 'rgba(8,8,11,0.85)');
    grad.addColorStop(1, 'rgba(8,8,11,0.25)');
    ctx.fillStyle = grad;
    ctx.fillRect(roll.x, lanes.y, hitX - roll.x, lanes.h);
    // hit line
    ctx.strokeStyle = C.hit;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(hitX, roll.y + 16);
    ctx.lineTo(hitX, lanes.y + lanes.h);
    ctx.stroke();
    // string names, on a strip of their own (notes that have passed slide under it)
    ctx.fillStyle = '#0a0a0e';
    ctx.fillRect(roll.x, lanes.y, L.gutter, lanes.h);
    const lf = Math.round(Math.max(12, Math.min(18, laneH * 0.36)));
    ctx.font = `700 ${lf}px ${FONT}`;
    for (let s = 1; s <= n; s++) {
      const lane = this.laneOf(s, st.lowOnTop);
      const y = lanes.y + (lane + 0.5) * laneH;
      ctx.fillStyle = '#0c0c10';
      roundRect(ctx, roll.x + 3, y - lf * 0.75, L.gutter - 6, lf * 1.5, 4);
      ctx.fill();
      ctx.fillStyle = STRING_COLORS[s - 1]?.fill ?? '#888';
      ctx.fillText(STRING_NAMES[s - 1] ?? String(s), roll.x + L.gutter / 2, y + 1);
    }
    if (!this.part.notes.length) {
      ctx.fillStyle = C.dim;
      ctx.font = `500 14px ${FONT}`;
      ctx.fillText('No guitar notes were found in this part.', roll.x + roll.w / 2, lanes.y + lanes.h / 2);
    }
    ctx.restore();
  }

  /** The note group sounding at `t` (or the last one before it), and the ones after it. */
  private coachClusters(t: number): { now: Cluster | null; next: Cluster[] } {
    const cl = this.clusters;
    let lo = 0;
    let hi = cl.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cl[m].start <= t + 0.04) lo = m + 1;
      else hi = m;
    }
    const i = lo - 1;
    const now = i >= 0 && t - cl[i].end < 1.2 ? cl[i] : null;
    return { now, next: cl.slice(i + 1, i + 3) };
  }

  private drawCoach(st: TabRollState, L: TabRollLayout): void {
    const ctx = this.ctx;
    const r = L.coach!;
    ctx.fillStyle = C.bg;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = '#1a1a21';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (L.kind === 'side') {
      ctx.moveTo(r.x + r.w - 0.5, r.y);
      ctx.lineTo(r.x + r.w - 0.5, r.y + r.h);
    } else {
      ctx.moveTo(r.x, r.y + 0.5);
      ctx.lineTo(r.x + r.w, r.y + 0.5);
    }
    ctx.stroke();
    const { now, next } = this.coachClusters(st.time);
    const items: { title: string; cl: Cluster | null; prev?: Cluster | null }[] = [];
    if (now) items.push({ title: 'Now', cl: now });
    else items.push({ title: next.length ? 'First' : 'Now', cl: next[0] ?? null });
    const rest = now ? next : next.slice(1);
    items.push({ title: 'Next', cl: rest[0] ?? null, prev: items[0].cl });
    items.push({ title: 'After that', cl: rest[1] ?? null, prev: rest[0] ?? null });
    L.cards.forEach((card, i) => this.drawCard(card, items[i], L.kind, st.lowOnTop));
  }

  private drawCard(r: Rect, item: { title: string; cl: Cluster | null; prev?: Cluster | null } | undefined, kind: TabRollLayout['kind'], lowOnTop: boolean): void {
    if (!item || r.h < 60 || r.w < 90) return;
    const compact = kind !== 'wide';
    const ctx = this.ctx;
    ctx.fillStyle = C.card;
    roundRect(ctx, r.x, r.y, r.w, r.h, 12);
    ctx.fill();
    ctx.strokeStyle = C.cardLine;
    ctx.lineWidth = 1;
    ctx.stroke();
    const pad = compact ? 8 : 11;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.title;
    ctx.font = `600 ${compact ? 10.5 : 11}px ${FONT}`;
    ctx.fillText(item.title.toUpperCase(), r.x + pad, r.y + pad + 9);
    const notes = item.cl?.notes ?? [];
    const textLines = 2;
    const lineH = compact ? 15 : 17;
    const textH = textLines * lineH + 4;
    if (kind === 'portrait') {
      // a phone held upright: little height, so the neck lies sideways like the tab roll above it
      const diag = { x: r.x + pad + 14, y: r.y + pad + 16, w: r.w - pad * 2 - 14, h: r.h - pad * 2 - 16 - textH };
      if (diag.h > 36) this.drawNeck(diag, notes, lowOnTop);
    } else {
      const diag = { x: r.x + pad + 18, y: r.y + pad + 22, w: r.w - pad * 2 - 24, h: r.h - pad * 2 - 22 - textH };
      if (diag.h > 40) this.drawHand(diag, notes);
    }
    // sentence
    const sentence = item.cl ? describeNotes(item.cl, item.title === 'Now' ? null : (item.prev ?? null)) : item.title === 'Now' ? 'Press play.' : '';
    ctx.fillStyle = C.text;
    ctx.font = `500 ${compact ? 12 : 13}px ${FONT}`;
    ctx.textAlign = 'left';
    wrapText(ctx, sentence, r.x + pad, r.y + r.h - pad - textH + lineH, r.w - pad * 2, lineH, textLines);
  }

  /** The fret window for `notes`: 4 frets from `base` (1 when everything fits near the nut). */
  private windowFor(notes: GuitarNote[]): number {
    const fretted = notes.filter((x) => x.fret > 0).map((x) => x.fret);
    if (!fretted.length) return 1;
    const lo = Math.min(...fretted);
    const hi = Math.max(...fretted);
    return hi > 4 ? Math.max(1, Math.min(lo, hi - 3)) : 1;
  }

  /** A fretboard window lying sideways (strings across, in the roll's order; the nut on the left) with the notes as dots. */
  private drawNeck(r: Rect, notes: GuitarNote[], lowOnTop: boolean): void {
    const ctx = this.ctx;
    const n = this.part.strings;
    const span = 4;
    const base = this.windowFor(notes);
    const labelH = 12;
    const sy = (r.h - labelH) / (n - 1 + 0.6);
    const fw = r.w / span;
    const y0 = r.y + labelH + sy * 0.3;
    const x0 = r.x;
    const R = Math.max(4.5, Math.min(sy * 0.62, fw * 0.3));
    const rowOf = (s: number) => (lowOnTop ? n - s : s - 1);
    ctx.fillStyle = C.board;
    roundRect(ctx, x0, y0 - sy * 0.3, r.w, sy * (n - 1 + 0.6), 3);
    ctx.fill();
    ctx.font = `500 10px ${MONO}`;
    ctx.fillStyle = C.dim;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let f = 0; f < span; f++) ctx.fillText(String(base + f), x0 + (f + 0.5) * fw, r.y + 5);
    for (let f = 0; f <= span; f++) {
      const nut = f === 0 && base === 1;
      ctx.strokeStyle = nut ? '#dcdce4' : C.fret;
      ctx.lineWidth = nut ? 3 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x0 + f * fw, y0 - sy * 0.3);
      ctx.lineTo(x0 + f * fw, y0 + sy * (n - 1 + 0.3));
      ctx.stroke();
    }
    for (let s = 1; s <= n; s++) {
      const y = y0 + rowOf(s) * sy;
      ctx.strokeStyle = STRING_COLORS[s - 1]?.fill ?? '#888';
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1 + (s - 1) * 0.25;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + r.w, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = STRING_COLORS[s - 1]?.fill ?? '#888';
      ctx.font = `700 10px ${FONT}`;
      ctx.fillText(STRING_NAMES[s - 1] ?? '', x0 - 8, y);
    }
    for (const nt of notes) {
      const y = y0 + rowOf(nt.string) * sy;
      const col = STRING_COLORS[nt.string - 1] ?? STRING_COLORS[0];
      if (nt.fret === 0) {
        ctx.strokeStyle = col.fill;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x0 + 2, y, Math.max(3.5, R * 0.6), 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      const c = nt.fret - base;
      if (c < 0 || c >= span) continue;
      const x = x0 + (c + 0.5) * fw;
      ctx.fillStyle = col.fill;
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fill();
      if (nt.finger) {
        ctx.fillStyle = col.ink;
        ctx.font = `800 ${Math.round(R * 1.3)}px ${FONT}`;
        ctx.fillText(String(nt.finger), x, y + 0.5);
      }
    }
  }

  /** A fretboard window (chord-box orientation: low E on the left, the nut on top) with the notes as dots. */
  private drawHand(r: Rect, notes: GuitarNote[]): void {
    const ctx = this.ctx;
    const n = this.part.strings;
    const fretted = notes.filter((x) => x.fret > 0).map((x) => x.fret);
    const span = 4;
    let base = 1;
    if (fretted.length) {
      const lo = Math.min(...fretted);
      const hi = Math.max(...fretted);
      if (hi > span) base = Math.max(1, Math.min(lo, hi - span + 1));
    }
    const labelH = 15;
    const sx = Math.min(r.w / (n - 1), ((r.h - labelH - 8) / span) * 0.95);
    const fh = Math.min(sx * 1.1, (r.h - labelH - 8) / span);
    const bw = sx * (n - 1);
    const x0 = r.x + (r.w - bw) / 2;
    const y0 = r.y + 6;
    const R = Math.max(5, Math.min(sx, fh) * 0.36);
    ctx.fillStyle = C.board;
    roundRect(ctx, x0 - 6, y0, bw + 12, fh * span, 3);
    ctx.fill();
    for (let f = 0; f <= span; f++) {
      const nut = f === 0 && base === 1;
      ctx.strokeStyle = nut ? '#dcdce4' : C.fret;
      ctx.lineWidth = nut ? 3.5 : 1.3;
      ctx.beginPath();
      ctx.moveTo(x0, y0 + f * fh);
      ctx.lineTo(x0 + bw, y0 + f * fh);
      ctx.stroke();
    }
    ctx.font = `500 10.5px ${MONO}`;
    ctx.fillStyle = C.dim;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let f = 0; f < span; f++) ctx.fillText(String(base + f), x0 - 10, y0 + (f + 0.5) * fh);
    // strings: low E (string n) on the left
    ctx.textAlign = 'center';
    for (let i = 0; i < n; i++) {
      const s = n - i;
      const x = x0 + i * sx;
      ctx.strokeStyle = STRING_COLORS[s - 1]?.fill ?? '#888';
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1 + (s - 1) * 0.3;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + fh * span);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = STRING_COLORS[s - 1]?.fill ?? '#888';
      ctx.font = `700 11px ${FONT}`;
      ctx.fillText(STRING_NAMES[s - 1] ?? '', x, y0 + fh * span + 10);
    }
    for (const nt of notes) {
      const i = n - nt.string;
      const x = x0 + i * sx;
      const col = STRING_COLORS[nt.string - 1] ?? STRING_COLORS[0];
      if (nt.fret === 0) {
        ctx.strokeStyle = col.fill;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y0 - R * 0.2 - 2, Math.max(4, R * 0.55), 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      const row = nt.fret - base;
      if (row < 0 || row >= span) continue;
      const y = y0 + (row + 0.5) * fh;
      ctx.fillStyle = col.fill;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(x, y, R + 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(x, y, R + 1, 0, Math.PI * 2);
      ctx.fill();
      if (nt.finger) {
        ctx.fillStyle = col.ink;
        ctx.font = `800 ${Math.round(R * 1.15)}px ${FONT}`;
        ctx.fillText(String(nt.finger), x, y + 0.5);
      }
    }
  }
}

/** A plain sentence for a group of notes ("Fret 5 on the G string, finger 3"). */
export function describeNotes(cl: { notes: GuitarNote[]; start: number }, prev: { notes: GuitarNote[]; end: number } | null): string {
  const notes = cl.notes;
  if (!notes.length) return '';
  if (notes.length === 1) {
    const nt = notes[0];
    const name = STRING_LONG_NAMES[nt.string - 1] ?? `${ordinal(nt.string)}`;
    // the same string straight after the note before it: a slide or hammer-on, no new pick
    if (prev && prev.notes.length === 1 && prev.notes[0].string === nt.string && cl.start - prev.end < 0.04 && prev.notes[0].fret !== nt.fret) {
      return nt.fret === 0 ? 'Then the open string, no new pick.' : `Then fret ${nt.fret} on the same string, no new pick.`;
    }
    if (nt.fret === 0) return `Open ${name} string.`;
    return `Fret ${nt.fret} on the ${name} string${nt.finger ? `, ${ordinal(nt.finger)} finger` : ''}.`;
  }
  const open = notes.filter((n) => n.fret === 0).length;
  return `${notes.length} strings together${open === notes.length ? ', all open' : ''}.`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number, maxLines: number): void {
  const words = text.split(' ');
  let line = '';
  let lines = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxW && line) {
      if (lines === maxLines - 1) {
        let t = line;
        while (t && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
        ctx.fillText(`${t}…`, x, y + lines * lineH);
        return;
      }
      ctx.fillText(line, x, y + lines * lineH);
      lines++;
      line = words[i];
    } else line = test;
  }
  if (line) ctx.fillText(line, x, y + lines * lineH);
}
