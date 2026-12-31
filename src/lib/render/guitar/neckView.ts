/**
 * The Guitar view's "Midnight neck" look: a tilted 3D guitar neck (neckScene.ts) the camera follows the hand
 * along (neckPath.ts), gold notes with a glow down the ringing string, the next note in a dark ring, and a slim
 * tab on top. The 3D is drawn on one canvas, the tab and every number on a second one over it, so numbers stay
 * upright and sharp. It shows strings and frets, never fingers: those are the player's choice. Everything
 * depends on the song time only. Throws when the browser has no WebGL (the view then shows the printed tab).
 */
import * as THREE from 'three';
import { UNSURE_CONF, STRING_NAMES } from '../../guitar/tuning';
import type { GuitarNote } from '../../guitar/types';
import { captionOf, clusterNotes, fretLabel, nowAndNext, type CleanTabLayout, type CleanTabPart, type CleanTabState, type Cluster, type GuitarRenderer } from './cleanTab';
import { reachedFrom, type Reached } from '../../guitar/playing';
import { drawReached, drawVibrato, freeOver, type MarkLook } from './tabMarks';
import { FRETS, NeckPath, SCALE, bendAt, fretX, halfWidth, neckLayout, noteX, stringZ, type NeckLayout } from './neckPath';
import { GOLD, buildNeck, roomLight, type NeckScene } from './neckScene';

const FONT = 'Inter Variable, Inter, system-ui, -apple-system, sans-serif';
/** how early the next note shows (s) */
/** how long the marker is seen sliding to its fret (s) */
const SLIDE_SECONDS = 0.12;
const LEAD = 1.3;
const EMPTY: CleanTabPart = { notes: [], tempo: { bpm: 120, beats: [], beatsPerBar: 4, downbeatIndex: 0, confidence: 0, source: 'estimated' }, duration: 0, strings: 6 };
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

interface Spot {
  note: GuitarNote;
  x: number;
  y: number;
  r: number;
  on: boolean;
  alpha: number;
}

export class NeckRenderer implements GuitarRenderer {
  private readonly gl: THREE.WebGLRenderer;
  private readonly ui: CanvasRenderingContext2D;
  private readonly cam = new THREE.PerspectiveCamera(30, 1, 1, 400);
  private readonly light: THREE.Texture;
  private neck: NeckScene | null = null;
  private neckKey = '';
  private part: CleanTabPart = EMPTY;
  /** sorted by start */
  private notes: GuitarNote[] = [];
  private longest = 0;
  private clusters: Cluster[] = [];
  private reached: Map<number, Reached<GuitarNote>> = new Map();
  private path = new NeckPath([], 0);
  private w = 1;
  private h = 1;
  private dpr = 1;
  private spots: Spot[] = [];
  private readonly v = new THREE.Vector3();
  layout: CleanTabLayout;
  caption = '';

  constructor(
    glCanvas: HTMLCanvasElement,
    private readonly uiCanvas: HTMLCanvasElement,
  ) {
    const ctx = uiCanvas.getContext('2d');
    if (!ctx) throw new Error('No 2D canvas');
    this.ui = ctx;
    this.gl = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, alpha: true });
    this.gl.toneMapping = THREE.NeutralToneMapping;
    this.gl.setClearColor(0, 0);
    this.light = roomLight(this.gl);
    this.layout = this.publicLayout(neckLayout(1, 1, 6));
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.w = Math.max(1, cssW);
    this.h = Math.max(1, cssH);
    this.dpr = dpr;
    this.uiCanvas.width = Math.round(this.w * dpr);
    this.uiCanvas.height = Math.round(this.h * dpr);
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(this.w, this.h, false);
  }

  setPart(part: CleanTabPart): void {
    this.part = part;
    this.notes = [...part.notes].sort((a, b) => a.start - b.start || a.string - b.string);
    this.longest = this.notes.reduce((m, n) => Math.max(m, n.dur), 0);
    this.clusters = clusterNotes(part.notes);
    this.reached = reachedFrom(part.notes);
    this.path = new NeckPath(this.notes, part.duration, part.capo ?? 0);
    const key = `${part.strings}/${part.capo ?? 0}`;
    if (key !== this.neckKey) {
      this.neck?.dispose();
      this.neck = buildNeck(part.strings, part.capo ?? 0, this.light);
      this.neckKey = key;
    }
  }

  dispose(): void {
    this.neck?.dispose();
    this.neck = null;
    this.light.dispose();
    this.gl.dispose();
    // phones keep only a few WebGL contexts: give this one back now (a canvas still on the page may be drawn on again)
    if (!this.gl.domElement.isConnected) this.gl.forceContextLoss();
  }

  private publicLayout(L: NeckLayout): CleanTabLayout {
    const kind = this.w > this.h * 1.35 && this.h < 520 ? 'side' : this.w < 760 ? 'portrait' : 'wide';
    const { x, y, w, h } = L.tab;
    const under = y + h + 20;
    return { kind, tab: { x, y: 0, w, h: under }, staff: { x, y, w, h }, lineGap: L.lineGap, hitX: L.hitX, pps: L.pps, guitar: { x: 0, y: under, w: this.w, h: Math.max(0, this.h - under) } };
  }

  /** the first note starting at or after t (index into notes) */
  private indexAt(t: number): number {
    let lo = 0;
    let hi = this.notes.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.notes[m].start < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  /** Every note between two times, ringing ones included. */
  private between(a: number, b: number): GuitarNote[] {
    const out: GuitarNote[] = [];
    for (let i = this.indexAt(a - this.longest - 0.3); i < this.notes.length && this.notes[i].start <= b; i++) if (this.notes[i].start + Math.max(this.notes[i].dur, 0.25) >= a) out.push(this.notes[i]);
    return out;
  }

  /** What rings at t: one note per string, the last one picked. */
  private ringing(t: number): GuitarNote[] {
    const by = new Map<number, GuitarNote>();
    for (const n of this.between(t, t + 0.02)) if (n.string >= 1 && n.string <= this.part.strings) by.set(n.string, n);
    return [...by.values()];
  }

  render(st: CleanTabState): void {
    const L = neckLayout(this.w, this.h, this.part.strings, st.zoom);
    this.layout = this.publicLayout(L);
    const { now, next } = nowAndNext(this.clusters, st.time);
    this.caption = captionOf(now, next, this.part.names, this.reached);
    const ctx = this.ui;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.neck) {
      this.aim(st.time, L);
      this.place(st.time, next);
      this.gl.render(this.neck.scene, this.cam);
      this.drawFretNumbers(st.time, L);
      this.drawSpots(st);
    }
    this.drawTab(st, L);
  }

  /** The camera over the hand, turned so the neck runs downhill to the right. */
  private aim(t: number, L: NeckLayout): void {
    const { x, spread } = this.path.at(t);
    const dist = L.dist * clamp(0.8 + spread / 60, 1, 1.45);
    const cam = this.cam;
    cam.aspect = this.w / this.h;
    cam.up.set(-Math.sin(L.tilt), 0, -Math.cos(L.tilt));
    cam.position.set(x + 1 + dist * 0.34, dist, dist * 0.1);
    cam.lookAt(x + 1, 0, 0);
    cam.setViewOffset(this.w, this.h, Math.round((0.5 - L.cx) * this.w), Math.round((0.5 - L.cy) * this.h), this.w, this.h);
    cam.updateMatrixWorld();
  }

  private project(x: number, y: number, z: number): { x: number; y: number } {
    this.v.set(x, y, z).project(this.cam);
    return { x: ((this.v.x + 1) / 2) * this.w, y: ((1 - this.v.y) / 2) * this.h };
  }

  /** Puts the markers on what rings now and what comes next. */
  private place(t: number, next: Cluster | null): void {
    const strings = this.part.strings;
    const capo = this.part.capo ?? 0;
    const { markers } = this.neck!;
    this.spots = [];
    for (const m of markers) for (const p of Object.values(m)) (p as THREE.Object3D).visible = false;
    const at = (n: GuitarNote) => {
      const x = n.fret === 0 ? (capo ? noteX(capo) : noteX(0)) : noteX(Math.min(FRETS, capo + n.fret));
      return { x, z: stringZ(n.string, x, strings) };
    };
    const ringing = this.ringing(t);
    for (const n of ringing) {
      const m = markers[n.string - 1];
      const age = Math.max(0, t - n.start);
      const to = at(n);
      let { x, z: z0 } = to;
      // a slide: the finger travels from the fret before
      const r = this.reached.get(n.id);
      if (r?.how === 'slide' && r.before && age < SLIDE_SECONDS) {
        const p = at(r.before);
        const k = 1 - (1 - age / SLIDE_SECONDS) ** 2;
        x = p.x + (to.x - p.x) * k;
        z0 = p.z + (to.z - p.z) * k;
      }
      const len = Math.max(n.dur, 0.25);
      const left = clamp((len - age) / Math.min(0.25, len), 0, 1);
      const bend = bendAt(n, t);
      // a bend pushes the high strings toward the low ones, and the low ones the other way
      const z = z0 + bend * 0.42 * (n.string <= strings / 2 ? 1 : -1);
      const pop = 1 + 0.35 * Math.exp(-age * 14);
      const y = n.fret === 0 && capo ? 1.05 : 0.5;
      m.disc.visible = true;
      m.disc.position.set(x, y, z);
      m.disc.scale.set(pop, 1, pop);
      m.ring.visible = age < 0.45;
      m.ring.position.set(x, y + 0.02, z);
      m.ring.scale.setScalar(0.7 + age * 5.1);
      m.ring.material.opacity = 0.8 * Math.max(0, 1 - age / 0.45);
      const zb = stringZ(n.string, fretX(22), strings);
      m.glow.visible = m.halo.visible = true;
      m.glow.position.set((x + SCALE) / 2, 0.42, (z + zb) / 2);
      m.glow.scale.set(SCALE - x, 0.95 + 0.3 * Math.sin(t * 64), 1);
      m.glow.rotation.z = -Math.atan2(zb - z, SCALE - x);
      m.glow.material.opacity = 0.85 * left * (0.55 + 0.45 * Math.exp(-age * 1.2));
      m.halo.position.set(x, 0.3, z);
      m.halo.scale.setScalar(6);
      m.halo.material.opacity = 0.5 * left;
      this.spot(n, x, y, z, true, 1);
    }
    if (!next || next.start - t > LEAD) return;
    const near = clamp(1 - (next.start - t) / LEAD, 0, 1);
    for (const n of next.notes) {
      if (n.string < 1 || n.string > strings || ringing.some((r) => r.string === n.string && r.fret === n.fret)) continue;
      const m = markers[n.string - 1];
      const { x, z } = at(n);
      const alpha = 0.25 + 0.65 * near;
      const y = n.fret === 0 && capo ? 1.05 : 0.34;
      m.next.visible = m.nextRing.visible = true;
      m.next.position.set(x, y, z);
      m.next.material.opacity = alpha * 0.85;
      m.nextRing.position.set(x, y + 0.07, z);
      m.nextRing.material.opacity = alpha;
      m.nextRing.scale.setScalar(1.5 - 0.5 * near);
      this.spot(n, x, y, z, false, alpha);
    }
  }

  /** Remembers where a marker is on the stage; an open string whose nut is out of sight gets one at the edge. */
  private spot(note: GuitarNote, x: number, y: number, z: number, on: boolean, alpha: number): void {
    const p = this.project(x, y + 0.1, z);
    const q = this.project(x + 0.66, y + 0.1, z);
    const r = Math.hypot(q.x - p.x, q.y - p.y);
    const top = this.layout.guitar!.y;
    const seen = (s: { x: number; y: number }) => s.x > r && s.x < this.w - r && s.y > top + r && s.y < this.h - r;
    if (!seen(p) && note.fret === 0) {
      for (let k = x; k < SCALE; k += 0.5) {
        const s = this.project(k, y, stringZ(note.string, k, this.part.strings));
        if (!seen(s)) continue;
        this.spots.push({ note, x: s.x, y: s.y, r, on, alpha });
        return;
      }
    }
    this.spots.push({ note, x: p.x, y: p.y, r, on, alpha });
  }

  private drawFretNumbers(t: number, L: NeckLayout): void {
    const capo = this.part.capo ?? 0;
    const strings = this.part.strings;
    const played = new Set(this.ringing(t).map((n) => n.fret));
    const top = this.layout.guitar!.y;
    for (let f = capo + 1; f <= FRETS; f++) {
      const x = (fretX(f) + fretX(f - 1)) / 2;
      const off = halfWidth(x, strings) + (L.tilt > 0.6 ? 2.1 : 1.7);
      const n = this.project(x, 0, 0);
      const fits = (p: { x: number; y: number }) => p.x >= 10 && p.x <= this.w - 10 && p.y >= top + 14 && p.y <= this.h - 8 && n.y <= this.h + 60;
      // above the neck; under it where the tab is in the way (a phone on its side)
      let p = this.project(x, 0, -off);
      if (!fits(p) && p.y < top + 14 && n.y > top) p = this.project(x, 0, off);
      if (!fits(p)) continue;
      const on = played.has(f - capo);
      // as big as the space between two frets allows
      const q = this.project(fretX(f), 0, 0);
      const room = 2 * Math.hypot(q.x - n.x, q.y - n.y);
      const size = Math.min(17, room * 0.55);
      if (size < 9 && !on) continue;
      this.text(String(f - capo), p.x, p.y, on ? 800 : 600, on ? Math.max(15, size * 1.42) : size, on ? '#ffc65a' : 'rgba(240,228,250,.62)');
    }
  }

  private drawSpots(st: CleanTabState): void {
    const ctx = this.ui;
    for (const s of [...this.spots].sort((a, b) => Number(a.on) - Number(b.on))) {
      ctx.globalAlpha = s.alpha;
      const atEdge = s.note.fret === 0;
      if (atEdge) {
        // open strings also away from the nut: a small disc of their own
        ctx.fillStyle = s.on ? GOLD : 'rgba(26,10,24,.85)';
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (st.selected === s.note.id) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.text(String(s.note.fret), s.x, s.y + s.r * 0.05, 800, Math.max(11, s.r * (s.note.fret > 9 ? 1.05 : 1.2)), s.on ? '#2a1400' : '#fff1dc');
      ctx.globalAlpha = 1;
    }
  }

  private text(s: string, x: number, y: number, weight: number, size: number, color: string): void {
    const ctx = this.ui;
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
  }

  private lineY(string: number, L: NeckLayout, lowOnTop: boolean): number {
    return L.tab.y + (lowOnTop ? this.part.strings - string : string - 1) * L.lineGap;
  }

  private drawTab(st: CleanTabState, L: NeckLayout): void {
    const ctx = this.ui;
    const { tab, lineGap, hitX, pps } = L;
    const right = tab.x + tab.w;
    const left = tab.x + 26;
    const X = (t: number) => hitX + (t - st.time) * pps;
    // the neck fades out behind the tab
    const depth = tab.y + tab.h + 46;
    const shade = ctx.createLinearGradient(0, 0, 0, depth);
    shade.addColorStop(0, '#170b26');
    shade.addColorStop(0.74, 'rgba(23,11,38,.88)');
    shade.addColorStop(1, 'rgba(23,11,38,0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, this.w, depth);
    const top = tab.y - lineGap * 0.6;
    const height = tab.h + lineGap * 1.2;
    if (st.loop && st.loop.end > st.loop.start) {
      const a = Math.max(left, X(st.loop.start));
      const b = Math.min(right, X(st.loop.end));
      if (b > a) {
        ctx.fillStyle = 'rgba(255,178,46,.13)';
        ctx.fillRect(a, top, b - a, height);
      }
    }
    const line = (x0: number, y0: number, x1: number, y1: number, color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    const names = this.part.names ?? STRING_NAMES;
    for (let s = 1; s <= this.part.strings; s++) {
      const y = Math.round(this.lineY(s, L, st.lowOnTop)) + 0.5;
      line(left, y, right, y, 'rgba(235,220,255,.2)', 1);
      this.text(names[s - 1] ?? String(s), tab.x + 12, y, 700, clamp(lineGap * 0.62, 10, 13), 'rgba(235,220,255,.55)');
    }
    const { beats, beatsPerBar, downbeatIndex } = this.part.tempo;
    if (beatsPerBar > 0)
      for (let i = ((downbeatIndex % beatsPerBar) + beatsPerBar) % beatsPerBar; i < beats.length; i += beatsPerBar) {
        const x = Math.round(X(beats[i])) + 0.5;
        if (x < left || x > right) continue;
        line(x, tab.y, x, tab.y + tab.h, 'rgba(235,220,255,.28)', 1);
      }
    line(hitX, tab.y - 11, hitX, tab.y + tab.h + 11, GOLD, 2);
    const size = clamp(lineGap * 0.94, 13, 25);
    const visible = this.between(st.time - (hitX - left) / pps - 0.3, st.time + (right - hitX) / pps);
    // the next note on the same string: a number (or a bend, "14b16") never covers it
    const nextOn = new Map<number, number>();
    const until = new Map<number, number>();
    for (let i = visible.length - 1; i >= 0; i--) {
      const later = nextOn.get(visible[i].string);
      if (later !== undefined) until.set(visible[i].id, later);
      nextOn.set(visible[i].string, visible[i].start);
    }
    // how they are played: bows, slides and waves between the numbers
    const look: MarkLook = { lineGap, size, ink: '#ffd9a0', paper: '#1a0d2b', font: FONT };
    const half = (n: GuitarNote) => {
      const label = fretLabel(n);
      ctx.font = `800 ${label.length > 2 ? size * 0.78 : size}px ${FONT}`;
      return [ctx.measureText(String(n.fret)).width / 2, ctx.measureText(label).width] as const;
    };
    for (const n of visible) {
      const r = this.reached.get(n.id);
      const x = X(n.start);
      if ((!r?.before && !n.vibrato) || n.string > this.part.strings) continue;
      const y = this.lineY(n.string, L, st.lowOnTop);
      const [h, w] = half(n);
      ctx.globalAlpha = x < hitX ? clamp((x - left) / (hitX - left), 0, 0.55) : clamp((right - x) / 60, 0, 1);
      if (r?.before && X(r.before.start) > left) {
        const x0 = X(r.before.start);
        const [h0, w0] = half(r.before);
        drawReached(ctx, r, n, x0, x0 - h0 + w0 + 3, x, x - h - 3, y, freeOver(visible, n, r.before, st.lowOnTop, 16 / pps), look);
      }
      const end = Math.min(X(n.start + Math.max(n.dur, 0.3)), until.has(n.id) ? X(until.get(n.id)!) - 12 : Infinity, right - 4);
      if (n.vibrato && x > left) drawVibrato(ctx, x - h + w + 5, end - 4, y, look);
      ctx.globalAlpha = 1;
    }
    for (const n of visible) {
      const at = X(n.start);
      let x = at;
      if (x < left || x > right - 4 || n.string > this.part.strings) continue;
      const y = this.lineY(n.string, L, st.lowOnTop);
      const on = st.time >= n.start - 0.02 && st.time < n.start + Math.max(n.dur, 0.25);
      const past = !on && n.start < st.time;
      const label = fretLabel(n);
      let px = label.length > 2 ? size * 0.78 : size;
      ctx.font = `800 ${px}px ${FONT}`;
      let w = ctx.measureText(label).width;
      let half = ctx.measureText(String(n.fret)).width / 2;
      const room = until.has(n.id) ? (until.get(n.id)! - n.start) * pps - 5 : Infinity;
      if (w > room) {
        const k = Math.max(0.6, room / w);
        px *= k;
        w *= k;
        half *= k;
        ctx.font = `800 ${px}px ${FONT}`;
      }
      // the fret number stands at the note's start, the rest of a bend's label after it
      x = at - half + w / 2;
      ctx.globalAlpha = past ? clamp((at - left) / (hitX - left), 0, 0.55) : clamp((right - x) / 60, 0, 1);
      // the number sits in a gap of the line
      ctx.fillStyle = '#1a0d2b';
      ctx.fillRect(x - w / 2 - 3, y - lineGap / 2 + 1, w + 6, lineGap - 2);
      if (on || st.selected === n.id) {
        ctx.fillStyle = st.selected === n.id ? '#ffffff' : 'rgba(255,178,46,.24)';
        ctx.beginPath();
        ctx.roundRect(x - w / 2 - 6, y - lineGap * 0.52, w + 12, lineGap * 1.04, 7);
        ctx.fill();
      } else if (n.conf !== undefined && n.conf < UNSURE_CONF) {
        // the model was unsure: a short dotted underline says "check this note"
        ctx.setLineDash([3, 2.5]);
        line(x - w / 2 - 1, y + lineGap * 0.46, x + w / 2 + 1, y + lineGap * 0.46, '#ff8f6b', 2);
        ctx.setLineDash([]);
      }
      this.text(label, x, y + 1, 800, px, st.selected === n.id ? '#170b26' : on || past ? (on ? '#ffc65a' : 'rgba(235,220,255,.7)') : '#ffffff');
      ctx.globalAlpha = 1;
    }
    if (!this.notes.length) this.text('No guitar notes were found in this part.', this.w / 2, tab.y + tab.h / 2, 500, 14, 'rgba(235,220,255,.8)');
  }

  /** The note under a point (CSS px): a number in the tab, or a marker on the neck. */
  hitTest(x: number, y: number, st: CleanTabState): number | null {
    let best: { id: number; d: number } | null = null;
    const L = neckLayout(this.w, this.h, this.part.strings, st.zoom);
    if (y > L.tab.y + L.tab.h + L.lineGap * 0.7) {
      for (const s of this.spots) {
        const d = Math.hypot(x - s.x, y - s.y) + (s.on ? 0 : 4);
        if (d < Math.max(24, s.r + 8) && (!best || d < best.d)) best = { id: s.note.id, d };
      }
      return best?.id ?? null;
    }
    for (const n of this.between(st.time - L.hitX / L.pps - 0.3, st.time + this.w / L.pps)) {
      const dx = Math.abs(x - (L.hitX + (n.start - st.time) * L.pps));
      const dy = Math.abs(y - this.lineY(n.string, L, st.lowOnTop));
      if (dx > 9 + fretLabel(n).length * 6 || dy > Math.max(L.lineGap / 2, 11)) continue;
      const d = dx + dy * 1.5;
      if (!best || d < best.d) best = { id: n.id, d };
    }
    return best?.id ?? null;
  }
}
