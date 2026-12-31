/**
 * The Guitar view: big clean tab (six lines, fret numbers, high e on top as in printed tab) that moves
 * right to left under a fixed playhead, with an upright guitar on the right that lights up where the notes
 * being played are, with their fret numbers. The note being played is circled in the tab and lit on the
 * guitar; the next one is a dashed ring on the guitar. A line on top says it in words ("Now: G string,
 * fret 5"). Canvas 2D on the audio clock like the piano roll, which is not touched; everything is drawn in
 * CSS pixels. Layouts: a phone held upright ('portrait'), a phone held sideways ('side') and wider screens
 * ('wide'); the guitar can be hidden (the Guitar tab's "Guitar beside the tab").
 */
import type { TempoInfo } from '../../music/types';
import { bendLabel, bendWords, type GuitarNote } from '../../guitar/types';
import { say, t } from '../../../i18n';
import { FROM_WORDS, VIBRATO_WORDS, reachedFrom, type Reached } from '../../guitar/playing';
import { drawReached, drawVibrato, freeOver, type MarkLook } from './tabMarks';
import { STRING_LONG_NAMES, STRING_NAMES, UNSURE_CONF } from '../../guitar/tuning';

export interface CleanTabPart {
  notes: readonly GuitarNote[];
  tempo: TempoInfo;
  duration: number;
  strings: number;
  /** each string's name, string 1 (the highest) first (absent: standard guitar names) */
  names?: readonly string[];
  /** the capo's fret (the notes' frets count from it) */
  capo?: number;
}

export interface CleanTabState {
  /** song time at the playhead */
  time: number;
  selected: number | null;
  lowOnTop: boolean;
  /** the guitar beside the tab */
  guitar: boolean;
  zoom: number;
  loop: { start: number; end: number } | null;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CleanTabLayout {
  kind: 'portrait' | 'side' | 'wide';
  /** the tab (caption line, bar numbers and staff) */
  tab: Rect;
  /** the staff: from the top line to the bottom line */
  staff: Rect;
  /** distance between two tab lines */
  lineGap: number;
  hitX: number;
  /** CSS px per second */
  pps: number;
  /** the guitar beside the tab (null: hidden) */
  guitar: Rect | null;
}

/** What the Guitar view needs from a look (this tab, or the neck in neckView.ts). */
export interface GuitarRenderer {
  readonly layout: CleanTabLayout;
  /** the words for what is played now, for screen readers and tests */
  readonly caption: string;
  resize(cssW: number, cssH: number, dpr: number): void;
  setPart(part: CleanTabPart): void;
  render(st: CleanTabState): void;
  hitTest(x: number, y: number, st: CleanTabState): number | null;
  dispose(): void;
}

export interface Cluster {
  start: number;
  end: number;
  notes: GuitarNote[];
}

const FONT = 'Inter Variable, Inter, system-ui, -apple-system, sans-serif';
const C = {
  paper: '#f7f5f0',
  line: '#a9a397',
  beat: '#e7e2d7',
  bar: '#1b1b1f',
  barText: '#8a8478',
  ink: '#1b1b1f',
  past: '#b8b2a6',
  ring: '#d6d0c3',
  accent: '#3a5bd9',
  unsure: '#d97706',
  wood: ['#3b2a1d', '#4a3424'],
  fret: '#bdb8ad',
  stringLine: '#ebe5d8',
  inlay: 'rgba(239,230,210,0.5)',
  body: ['#c7782f', '#8f4b17'],
};

/** Notes that start together (within 35 ms), in order. */
export function clusterNotes(notes: readonly GuitarNote[]): Cluster[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.string - b.string);
  const clusters: Cluster[] = [];
  for (const n of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && n.start - last.start <= 0.035) {
      last.notes.push(n);
      last.end = Math.max(last.end, n.start + n.dur);
    } else clusters.push({ start: n.start, end: n.start + n.dur, notes: [n] });
  }
  return clusters;
}

/** The cluster sounding at `t` (null: none) and the one after it. */
export function nowAndNext(cl: readonly Cluster[], t: number): { now: Cluster | null; next: Cluster | null } {
  let lo = 0;
  let hi = cl.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (cl[m].start <= t + 0.02) lo = m + 1;
    else hi = m;
  }
  const i = lo - 1;
  // "now" lasts while one of its notes rings, at least a short moment after the pick
  const now = i >= 0 && t < Math.max(cl[i].end, cl[i].start + 0.25) ? cl[i] : null;
  return { now, next: cl[i + 1] ?? null };
}

/** The words for this moment ("Now: G string, fret 5", or what comes next). */
export const captionOf = (now: Cluster | null, next: Cluster | null, names?: readonly string[], reached?: ReadonlyMap<number, Reached<GuitarNote>>): string =>
  now ? t('Now: {0}', [describeNow(now.notes, names, reached)]) : next ? t('Next: {0}', [describeNow(next.notes, names, reached)]) : '';

/** What the tab writes for a note: its fret, or a bend as in printed tab ("7b9", "7b9r7"). */
export const fretLabel = (n: Pick<GuitarNote, 'fret' | 'bend'>): string => (n.bend ? bendLabel(n.fret, n.bend) : String(n.fret));

/** "Now: G string, fret 5" for a group of notes played together (`names`: another tuning's strings). */
export function describeNow(notes: readonly GuitarNote[], names?: readonly string[], reached?: ReadonlyMap<number, Reached<GuitarNote>>): string {
  if (!notes.length) return '';
  if (notes.length === 1) {
    const n = notes[0];
    const name = (names ? names[n.string - 1] : STRING_LONG_NAMES[n.string - 1]) ?? `string ${n.string}`;
    const bend = n.bend ? t(n.bend.release !== undefined ? ', bend a {0} and release' : ', bend a {0}', [say(bendWords(n.bend.amount))]) : '';
    const from = reached?.get(n.id);
    const where = n.fret === 0 ? t('open {0} string', [say(name)]) : t('{0} string, fret {1}', [say(name), n.fret]);
    return where + (from ? t(FROM_WORDS[from.how]) : '') + bend + (n.vibrato ? t(VIBRATO_WORDS) : '');
  }
  const sorted = [...notes].sort((a, b) => b.string - a.string);
  return sorted.map((n) => `${(names ?? STRING_NAMES)[n.string - 1] ?? n.string} ${fretLabel(n)}`).join(' · ');
}

/**
 * The frets the guitar shows: from the nut when everything fits in `span` frets, otherwise a window
 * starting just below the lowest fretted note. `prev` keeps the window still while the notes stay in it.
 */
export function neckWindow(frets: readonly number[], span: number, prev?: { lo: number; hi: number }): { lo: number; hi: number } {
  const fretted = frets.filter((f) => f > 0);
  const max = fretted.length ? Math.max(...fretted) : 0;
  const min = fretted.length ? Math.min(...fretted) : 0;
  const fits = (w: { lo: number; hi: number }) => fretted.every((f) => f > w.lo && f <= w.hi) || (w.lo === 0 && max <= w.hi);
  if (prev && fits(prev) && !(prev.lo > 0 && max <= span)) return prev;
  if (max <= span) return { lo: 0, hi: span };
  const lo = Math.max(0, min - 2);
  return { lo, hi: Math.max(lo + span, max) };
}

export class CleanTabRenderer implements GuitarRenderer {
  private ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private part: CleanTabPart = { notes: [], tempo: { bpm: 120, beats: [], beatsPerBar: 4, downbeatIndex: 0, confidence: 0, source: 'estimated' }, duration: 0, strings: 6 };
  private clusters: Cluster[] = [];
  private reached: Map<number, Reached<GuitarNote>> = new Map();
  private win: { lo: number; hi: number } | undefined;
  layout: CleanTabLayout = this.computeLayout(true);
  /** the words last drawn on top ("Now: G string, fret 5"), for screen readers and tests */
  caption = '';

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('No 2D canvas');
    this.ctx = ctx;
  }

  dispose(): void {}

  resize(cssW: number, cssH: number, dpr: number): void {
    this.w = Math.max(1, cssW);
    this.h = Math.max(1, cssH);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
  }

  setPart(part: CleanTabPart): void {
    this.part = part;
    this.clusters = clusterNotes(part.notes);
    this.reached = reachedFrom(part.notes);
    this.win = undefined;
  }

  /** Where everything goes for this stage size. */
  computeLayout(guitar: boolean, zoom = 1): CleanTabLayout {
    const W = this.w;
    const H = this.h;
    // a phone held sideways: a wide, short stage (a phone held upright gives a stage about as wide as tall)
    const side = W > H * 1.35 && H < 520;
    const portrait = !side && W < 760;
    const kind = side ? 'side' : portrait ? 'portrait' : 'wide';
    const gw = !guitar ? 0 : portrait ? (W < 360 ? 112 : 132) : side ? 150 : Math.round(Math.max(200, Math.min(260, W * 0.18)));
    const tab = { x: 0, y: 0, w: W - gw, h: H };
    const caption = 34;
    const barStrip = 22;
    const bottom = side ? 14 : 26;
    const avail = Math.max(60, H - caption - barStrip - bottom);
    const lineGap = Math.max(18, Math.min(side ? 34 : 56, avail / 5.4));
    const staffH = lineGap * (this.part.strings - 1);
    const staffY = caption + barStrip + Math.max(0, (avail - staffH) / 2) * (side ? 0.5 : 0.75);
    const staff = { x: tab.x, y: staffY, w: tab.w, h: staffH };
    // the playhead: far enough in that the note being played is never under the string names
    const hitX = tab.x + Math.max(portrait ? 88 : 96, Math.min(200, tab.w * 0.2));
    const pps = Math.max(90, Math.min(320, lineGap * 4.4)) * zoom;
    return { kind, tab, staff, lineGap, hitX, pps, guitar: gw ? { x: W - gw, y: 0, w: gw, h: H } : null };
  }

  private nameOf(string: number): string {
    return (this.part.names ?? STRING_NAMES)[string - 1] ?? String(string);
  }

  private lineY(string: number, L: CleanTabLayout, lowOnTop: boolean): number {
    const k = lowOnTop ? this.part.strings - string : string - 1;
    return L.staff.y + k * L.lineGap;
  }

  private fretFont(L: CleanTabLayout): number {
    return Math.round(Math.max(14, Math.min(34, L.lineGap * 0.74)));
  }

  /** The note under a point (CSS px), or null: a fret number in the tab, or a lit dot on the guitar. */
  hitTest(x: number, y: number, st: CleanTabState): number | null {
    const L = this.computeLayout(st.guitar, st.zoom);
    if (L.guitar && x >= L.guitar.x) {
      const { now } = nowAndNext(this.clusters, st.time);
      let best: { id: number; d: number } | null = null;
      for (const n of now?.notes ?? []) {
        const p = this.neckGeometry(L.guitar, this.win ?? { lo: 0, hi: 12 }).dot(n);
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < 26 && (!best || d < best.d)) best = { id: n.id, d };
      }
      return best?.id ?? null;
    }
    if (y < L.staff.y - L.lineGap * 0.6 || y > L.staff.y + L.staff.h + L.lineGap * 0.6) return null;
    const fs = this.fretFont(L);
    let best: { id: number; d: number } | null = null;
    for (const n of this.part.notes) {
      const nx = L.hitX + (n.start - st.time) * L.pps;
      const ny = this.lineY(n.string, L, st.lowOnTop);
      const half = (fs * 0.62 * fretLabel(n).length) / 2 + 8;
      if (Math.abs(y - ny) > L.lineGap / 2 || Math.abs(x - nx) > half) continue;
      const d = Math.abs(x - nx);
      if (!best || d < best.d) best = { id: n.id, d };
    }
    return best?.id ?? null;
  }

  render(st: CleanTabState): void {
    const ctx = this.ctx;
    const L = this.computeLayout(st.guitar, st.zoom);
    this.layout = L;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = C.paper;
    ctx.fillRect(0, 0, this.w, this.h);
    const { now, next } = nowAndNext(this.clusters, st.time);
    this.drawTab(st, L, now);
    if (L.guitar) this.drawGuitar(st, L.guitar, now, next);
    this.drawCaption(L, now, next);
  }

  private drawCaption(L: CleanTabLayout, now: Cluster | null, next: Cluster | null): void {
    const ctx = this.ctx;
    const x = L.tab.x + 12;
    const maxW = L.tab.w - 24;
    const names = this.part.names;
    const text = captionOf(now, next, names, this.reached);
    this.caption = text;
    if (!text) return;
    const more = now && next && L.kind === 'wide' ? t('Next: {0}', [describeNow(next.notes, names, this.reached)]) : '';
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const fit = (s: string, w: number) => {
      if (ctx.measureText(s).width <= w) return s;
      let cut = s;
      while (cut.length > 1 && ctx.measureText(`${cut}…`).width > w) cut = cut.slice(0, -1);
      return `${cut}…`;
    };
    const pill = (s: string, px: number, strong: boolean) => {
      const label = fit(s, maxW - (px - x) - 30);
      const w = ctx.measureText(label).width + (strong ? 34 : 22);
      roundRect(ctx, px, 7, w, 22, 11);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = strong ? C.accent : '#ddd8cc';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (strong) {
        ctx.fillStyle = C.accent;
        ctx.beginPath();
        ctx.arc(px + 13, 18, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = strong ? C.accent : '#3a3833';
      ctx.fillText(label, px + (strong ? 23 : 11), 18.5);
      return w;
    };
    const w1 = pill(text, x, !!now);
    if (more && x + w1 + 10 + 120 < x + maxW) pill(more, x + w1 + 8, false);
  }

  private drawTab(st: CleanTabState, L: CleanTabLayout, now: Cluster | null): void {
    const ctx = this.ctx;
    const { tab, staff, lineGap, hitX, pps } = L;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tab.x, tab.y, tab.w, tab.h);
    ctx.clip();
    const tLeft = st.time - (hitX - tab.x) / pps;
    const tRight = st.time + (tab.x + tab.w - hitX) / pps;
    const X = (t: number) => hitX + (t - st.time) * pps;
    const top = staff.y - lineGap * 0.6;
    const bot = staff.y + staff.h + lineGap * 0.6;
    // A-B loop
    if (st.loop && st.loop.end > st.loop.start) {
      const a = Math.max(tab.x, X(st.loop.start));
      const b = Math.min(tab.x + tab.w, X(st.loop.end));
      if (b > a) {
        ctx.fillStyle = 'rgba(58,91,217,0.08)';
        ctx.fillRect(a, top, b - a, bot - top);
      }
    }
    // beats (faint) and bars (dark, numbered)
    const { beats, beatsPerBar, downbeatIndex } = this.part.tempo;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i < beats.length; i++) {
      const t = beats[i];
      if (t < tLeft - 1 || t > tRight + 1) continue;
      const k = i - downbeatIndex;
      const bar = beatsPerBar > 0 && k % beatsPerBar === 0;
      const x = Math.round(X(t)) + 0.5;
      ctx.strokeStyle = bar ? C.bar : C.beat;
      ctx.lineWidth = bar ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(x, staff.y);
      ctx.lineTo(x, staff.y + staff.h);
      ctx.stroke();
      if (bar && k >= 0) {
        ctx.fillStyle = C.barText;
        ctx.font = `italic 500 12px ${FONT}`;
        ctx.fillText(String(k / beatsPerBar + 1), x + 4, staff.y - Math.min(lineGap * 0.55, 18));
      }
    }
    // the six lines
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1.1;
    for (let s = 1; s <= this.part.strings; s++) {
      const y = Math.round(this.lineY(s, L, st.lowOnTop)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(tab.x, y);
      ctx.lineTo(tab.x + tab.w, y);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // notes: how long each rings (a light line along its string), then the numbers
    const fs = this.fretFont(L);
    const visible = this.part.notes.filter((n) => n.start <= tRight + 0.3 && n.start + n.dur >= tLeft - 0.3);
    ctx.lineCap = 'round';
    for (const n of visible) {
      if (n.dur < 0.2) continue;
      const y = this.lineY(n.string, L, st.lowOnTop);
      const x0 = X(n.start) + fs * 0.55;
      const x1 = X(n.start + n.dur);
      if (x1 <= x0) continue;
      ctx.strokeStyle = n.start + n.dur <= st.time ? 'rgba(184,178,166,0.35)' : 'rgba(27,27,31,0.13)';
      ctx.lineWidth = Math.max(3, lineGap * 0.14);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    // how they are played: bows, slides and waves between the numbers
    const look: MarkLook = { lineGap, size: fs, ink: C.ink, paper: C.paper, font: FONT };
    ctx.font = `700 ${fs}px ${FONT}`;
    const half = (n: GuitarNote) => ctx.measureText(fretLabel(n)).width / 2 + 3;
    for (const n of visible) {
      const y = this.lineY(n.string, L, st.lowOnTop);
      const x = X(n.start);
      const r = this.reached.get(n.id);
      ctx.globalAlpha = n.start + n.dur <= st.time ? 0.45 : 1;
      if (r?.before) drawReached(ctx, r, n, X(r.before.start), X(r.before.start) + half(r.before), x, x - half(n), y, freeOver(visible, n, r.before, st.lowOnTop, 18 / pps), look);
      if (n.vibrato) drawVibrato(ctx, x + half(n) + 2, X(n.start + Math.max(n.dur, 0.3)) - 6, y, look);
    }
    ctx.globalAlpha = 1;
    const nowIds = new Set(now?.notes.map((n) => n.id) ?? []);
    ctx.font = `700 ${fs}px ${FONT}`;
    for (const n of visible) {
      const x = X(n.start);
      const y = this.lineY(n.string, L, st.lowOnTop);
      const label = fretLabel(n);
      const tw = ctx.measureText(label).width;
      const isNow = nowIds.has(n.id);
      const past = !isNow && n.start + Math.max(n.dur, 0.25) <= st.time;
      const r = Math.max(fs * 0.78, tw / 2 + 6);
      // the number sits in a gap of the line, as in printed tab
      ctx.fillStyle = C.paper;
      ctx.fillRect(x - tw / 2 - 4, y - fs * 0.55, tw + 8, fs * 1.1);
      if (st.selected === n.id) {
        ctx.fillStyle = C.accent;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (isNow) {
        ctx.fillStyle = 'rgba(58,91,217,0.14)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = C.accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (n.conf !== undefined && n.conf < UNSURE_CONF) {
        // the model was unsure: a short dotted underline says "check this note"
        ctx.setLineDash([3, 2.5]);
        ctx.strokeStyle = past ? 'rgba(217,119,6,0.35)' : C.unsure;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - tw / 2 - 2, y + fs * 0.62);
        ctx.lineTo(x + tw / 2 + 2, y + fs * 0.62);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = st.selected === n.id ? '#ffffff' : isNow ? C.accent : past ? C.past : C.ink;
      ctx.fillText(label, x, y + fs * 0.04);
    }
    // what has been played fades a little; the playhead
    ctx.fillStyle = 'rgba(247,245,240,0.4)';
    ctx.fillRect(tab.x, top, hitX - tab.x - 2, bot - top);
    ctx.strokeStyle = C.accent;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(hitX, top - 8);
    ctx.lineTo(hitX, bot + 8);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // string names on a strip at the left edge (the past slides under it)
    const lw = Math.round(Math.max(16, Math.min(22, lineGap * 0.6)));
    ctx.fillStyle = C.paper;
    ctx.fillRect(tab.x, top, lw, bot - top);
    ctx.font = `700 ${Math.round(Math.max(10, Math.min(13, lineGap * 0.42)))}px ${FONT}`;
    ctx.fillStyle = C.barText;
    for (let s = 1; s <= this.part.strings; s++) ctx.fillText(this.nameOf(s), tab.x + lw / 2, this.lineY(s, L, st.lowOnTop));
    if (!this.part.notes.length) {
      ctx.fillStyle = C.barText;
      ctx.font = `500 14px ${FONT}`;
      ctx.fillText('No guitar notes were found in this part.', tab.x + tab.w / 2, staff.y + staff.h / 2);
    }
    ctx.restore();
  }

  /** Where things are on the upright guitar for a fret window. */
  private neckGeometry(r: Rect, win: { lo: number; hi: number }) {
    const label = 20;
    const cx = r.x + label + (r.w - label) / 2;
    const neckW = Math.min((r.w - label) * 0.84, 176);
    const head = win.lo === 0 ? Math.min(r.h * 0.13, 80) : 30;
    const bodyH = Math.min(r.h * 0.12, 70);
    const nutY = r.y + head + 10;
    const endY = r.y + r.h - bodyH;
    const raw = (f: number) => 1 - Math.pow(2, -f / 12);
    const span = raw(win.hi + 0.5) - raw(win.lo);
    const fy = (f: number) => nutY + ((raw(f) - raw(win.lo)) / span) * (endY - nutY);
    const midY = (f: number) => (f <= win.lo ? nutY - 13 : (fy(f - 1) + fy(f)) / 2);
    // low E on the left, as you see your own guitar when you look down at it
    const sx = (string: number) => cx - neckW / 2 + 11 + ((this.part.strings - string) * (neckW - 22)) / Math.max(1, this.part.strings - 1);
    const R = Math.min(((neckW - 22) / Math.max(1, this.part.strings - 1)) * 0.56, 17);
    return { cx, neckW, head, bodyH, nutY, endY, fy, midY, sx, R, dot: (n: GuitarNote) => ({ x: sx(n.string), y: midY(n.fret === 0 ? win.lo : n.fret) }) };
  }

  private drawGuitar(st: CleanTabState, r: Rect, now: Cluster | null, next: Cluster | null): void {
    const ctx = this.ctx;
    // the frets around what is played now and next (kept still while the notes stay in it)
    const near = this.part.notes.filter((n) => n.start + n.dur >= st.time - 0.5 && n.start <= st.time + 3).map((n) => n.fret);
    const span = r.w < 140 ? 9 : r.h < 360 ? 7 : 12;
    this.win = neckWindow(near.length ? near : [0], span, this.win);
    const win = this.win;
    const g = this.neckGeometry(r, win);
    const { cx, neckW, nutY, endY } = g;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.fillStyle = C.paper;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    // the top of the body, so it reads as a guitar
    const bodyTop = endY - 14;
    const grad = ctx.createLinearGradient(0, bodyTop, 0, r.y + r.h);
    grad.addColorStop(0, C.body[0]);
    grad.addColorStop(1, C.body[1]);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(r.x, r.y + r.h);
    ctx.bezierCurveTo(r.x, endY - 8, cx - neckW * 0.9, endY - 6, cx - neckW * 0.55, bodyTop);
    ctx.lineTo(cx + neckW * 0.55, bodyTop);
    ctx.bezierCurveTo(cx + neckW * 0.9, endY - 6, r.x + r.w, endY - 8, r.x + r.w, r.y + r.h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(42,26,13,0.85)';
    ctx.beginPath();
    ctx.arc(cx, r.y + r.h + 8, neckW * 0.42, 0, Math.PI * 2);
    ctx.fill();
    // headstock with six tuning pegs (from the nut only)
    if (win.lo === 0) {
      ctx.fillStyle = '#2f2218';
      ctx.beginPath();
      ctx.moveTo(cx - neckW * 0.5, nutY);
      ctx.lineTo(cx - neckW * 0.62, r.y + 10);
      ctx.quadraticCurveTo(cx, r.y - 4, cx + neckW * 0.62, r.y + 10);
      ctx.lineTo(cx + neckW * 0.5, nutY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#cfc8b8';
      for (let i = 0; i < 3; i++) {
        const py = r.y + 20 + (i * (g.head - 24)) / 2.6;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.arc(cx + side * neckW * 0.66, py, 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // the fretboard
    const wood = ctx.createLinearGradient(cx - neckW / 2, 0, cx + neckW / 2, 0);
    wood.addColorStop(0, C.wood[0]);
    wood.addColorStop(0.5, C.wood[1]);
    wood.addColorStop(1, C.wood[0]);
    ctx.fillStyle = wood;
    ctx.fillRect(cx - neckW / 2, win.lo === 0 ? nutY : r.y + 8, neckW, endY - (win.lo === 0 ? nutY : r.y + 8));
    ctx.fillStyle = C.inlay;
    for (let f = win.lo + 1; f <= win.hi; f++) {
      const m = f % 12;
      if (m === 3 || m === 5 || m === 7 || m === 9) {
        ctx.beginPath();
        ctx.arc(cx, g.midY(f), 5, 0, Math.PI * 2);
        ctx.fill();
      } else if (m === 0) {
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.arc(cx + side * neckW * 0.18, g.midY(f), 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (win.lo === 0) {
      ctx.fillStyle = '#f2ecdf';
      ctx.fillRect(cx - neckW / 2, nutY - 5, neckW, 6);
    }
    ctx.font = `500 11px JetBrains Mono, ui-monospace, monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let f = win.lo + 1; f <= win.hi; f++) {
      const y = g.fy(f);
      ctx.strokeStyle = C.fret;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - neckW / 2, y);
      ctx.lineTo(cx + neckW / 2, y);
      ctx.stroke();
      ctx.fillStyle = C.barText;
      ctx.fillText(String(f), cx - neckW / 2 - 5, g.midY(f));
    }
    for (let s = 1; s <= this.part.strings; s++) {
      ctx.strokeStyle = C.stringLine;
      ctx.lineWidth = 0.9 + (s - 1) * 0.45;
      ctx.beginPath();
      ctx.moveTo(g.sx(s), win.lo === 0 ? r.y + 14 : r.y + 8);
      ctx.lineTo(g.sx(s), endY - 14);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.font = `700 12px ${FONT}`;
    ctx.fillStyle = '#fff4e2';
    for (let s = 1; s <= this.part.strings; s++) ctx.fillText(this.nameOf(s), g.sx(s), r.y + r.h - g.bodyH * 0.25);
    const R = g.R;
    // next: a dashed ring with its fret number, to get ready
    ctx.font = `800 ${Math.round(R * 1.05)}px ${FONT}`;
    for (const n of next?.notes ?? []) {
      const p = g.dot(n);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(247,245,240,0.95)';
      ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(247,245,240,0.15)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#f7f5f0';
      ctx.fillText(String(n.fret), p.x, p.y + 0.5);
    }
    // now: a lit dot with the fret number
    ctx.font = `900 ${Math.round(R * 1.1)}px ${FONT}`;
    for (const n of now?.notes ?? []) {
      const p = g.dot(n);
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R * 2.6);
      glow.addColorStop(0, 'rgba(58,91,217,0.45)');
      glow.addColorStop(1, 'rgba(58,91,217,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, R * 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = st.selected === n.id ? '#1f3aa8' : C.accent;
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(n.fret), p.x, p.y + 0.5);
    }
    ctx.restore();
  }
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
