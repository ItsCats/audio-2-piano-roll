/**
 * Pointer input on the sheet in Edit mode. Mouse and pen: click selects (Shift / Ctrl / Cmd adds),
 * a drag on empty paper draws a box, dragging a selected note moves it (vertical: steps in the key,
 * Alt: semitones; sideways: grid steps) and commits on release as one undo step, a double-click on
 * a staff adds a note, right-click opens the menu. Touch: a one-finger drag always scrolls; only a
 * clean tap (under 8 px, under 450 ms) selects or, in Add mode, places a note.
 */
import { useRef } from 'react';
import { create } from 'zustand';
import type { SheetRenderer, SheetSlot, NoteHit } from '../../../lib/sheet/render';
import { addOp, lengthName, shiftOp } from '../../../lib/sheet/edit';
import { pitchLabel, stepInKey } from '../../../lib/sheet/pitch';
import { keyAt } from '../../../lib/sheet/keys';
import { audition, replacedByLastEdit, runSheetEdit, sheetCtx } from '../../../state/sheetEdit';
import { barMarkRefs, markSelOfHit, runMarkEdit } from '../../../state/sheetMarks';
import { resizeMarkOp } from '../../../lib/sheet/marks';
import { useSheetUi } from '../../../state/sheetUi';
import { useStudio } from '../../../state/studioStore';
import { getPlayer } from '../../../state/playback';
import { cursorAfterNotes, nextLength, writeState } from './sheetWrite';
import { selectBar } from './sheetBars';
import { snapForLength } from '../../../lib/sheet/write';

export interface SheetGhost {
  x: number;
  y: number;
  label: string;
  /** For ledger lines: the staff's top line, the gap, and the shown diatonic step from the top line. */
  staffTop: number;
  gap: number;
  /** Half-gap steps from the top line (positive = higher). */
  steps: number;
}

interface OverlayState {
  ghost: SheetGhost | null;
  /** The selected marking's box. */
  ring: { x0: number; y0: number; x1: number; y1: number } | null;
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Boxes of the selected noteheads: each gets a ring, drawn above the playback cursor. */
  sel: { x: number; y: number; w: number; h: number }[];
  /** The bar a click would select (the pointer is over its bar number area), or null. */
  barHover: number | null;
  set: (p: Partial<Omit<OverlayState, 'set'>>) => void;
}

export const useSheetOverlay = create<OverlayState>((set) => ({ ghost: null, ring: null, marquee: null, sel: [], barHover: null, set: (p) => set(p) }));

/**
 * The bar whose bar number area is under a point: the band above the treble staff (where the bar
 * numbers are), clear of the notes' usual ledger lines, or null.
 */
export function barHeadAt(r: SheetRenderer, p: { x: number; y: number }): number | null {
  const sc = r.drawnScore;
  if (!sc) return null;
  for (let m = 0; m < sc.measureCount; m++) {
    const b = r.box(m);
    const tops = r.staffTopsAt(m);
    if (!b || !tops || !b.gap) continue;
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= tops[0] - b.gap * 4.6 && p.y <= tops[0] - b.gap * 2.2) return m;
  }
  return null;
}

/** The bar under a point anywhere on its staves (a long press on a phone), or null. */
export function barUnder(r: SheetRenderer, p: { x: number; y: number }): number | null {
  const sc = r.drawnScore;
  if (!sc) return null;
  for (let m = 0; m < sc.measureCount; m++) {
    const b = r.box(m);
    if (b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.top && p.y <= b.bottom) return m;
  }
  return null;
}

/** The marking under a point, as a selection id (lib/sheet/marks.ts resolveMark), or null. */
export function markUnder(r: SheetRenderer, x: number, y: number, pointerType: string): string | null {
  const ctx = sheetCtx();
  if (!ctx) return null;
  const h = r.markAt(x, y, barMarkRefs(ctx), pointerType);
  return h ? markSelOfHit(ctx, h.id) : null;
}

/** The note whose drawn head is right under a point (no slack: a click beside it places a note). */
const headAt = (r: SheetRenderer, p: { x: number; y: number }): NoteHit | null => r.notesAt(p.x, p.y, 'mouse').find((h) => p.x >= h.x0 && p.x <= h.x1 && p.y >= h.y0 && p.y <= h.y1) ?? null;

/** Write mode: a click on a note selects it, and its hand's cursor goes to the note's end. */
function selectForWrite(h: NoteHit) {
  useStudio.getState().select(h.ids);
  useSheetUi.getState().set({ chips: [] });
  cursorAfterNotes(h.ids);
}

const slotGhost = (s: SheetSlot, len: number): SheetGhost => ({
  x: s.x,
  y: s.y,
  label: `${pitchLabel(s.midi)} · ${lengthName(len)}`,
  staffTop: s.staffTop,
  gap: s.gap,
  steps: Math.round((s.staffTop - s.y) / (s.gap / 2)),
});

let dragSeq = 0;

interface Down {
  x: number;
  y: number;
  cx: number;
  cy: number;
  t: number;
  type: string;
  hit: NoteHit | null;
  moved: boolean;
  mode: 'note' | 'marquee' | 'tap' | 'add' | 'markEnd' | 'done';
  /** markEnd: the end of the selected hairpin or pedal being dragged, and the y of its line. */
  end?: { which: 'start' | 'end'; y: number };
  additive: boolean;
}

export function useSheetPointer(opts: {
  renderer: () => SheetRenderer | null;
  layer: () => HTMLElement | null;
  enabled: boolean;
  onSeek: (t: number) => void;
}) {
  const down = useRef<Down | null>(null);
  /** Touch points on the sheet: a second finger (a pinch) cancels the tap. */
  const touches = useRef(new Set<number>());
  const pressTimer = useRef(0);
  const pressedAt = useRef(0);
  const lastTap = useRef<{ x: number; y: number; at: number; i: number } | null>(null);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = opts.layer()?.getBoundingClientRect();
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : null;
  };
  /** The slot snapped to the grid of the length being written (and onto the hand's cursor near it). */
  const writeSlot = (s: SheetSlot): SheetSlot => {
    const ctx = sheetCtx();
    if (!ctx) return s;
    const hand = s.staff === 2 ? 'L' : 'R';
    const pos = snapForLength(ctx, s.pos, nextLength(ctx), writeState(ctx)[hand]);
    return pos === s.pos ? s : { ...s, pos, x: opts.renderer()?.xAt(s.measure, pos) ?? s.x };
  };
  const ghostAt = (s: SheetSlot | null) => (s ? slotGhost(writeSlot(s), nextLength(sheetCtx())) : null);
  const addAt = (slot: SheetSlot, touch = false) => {
    const s = writeSlot(slot);
    const len = nextLength(sheetCtx());
    if (!runSheetEdit((c) => addOp(c, { pos: s.pos, midi: s.midi, staff: s.staff, len }), { quiet: touch })) return;
    const replaced = replacedByLastEdit();
    audition([s.midi]);
    // Write mode: that hand's cursor goes right after the note placed
    const placed = [...useStudio.getState().selection];
    if (placed.length) cursorAfterNotes(placed);
    // a tap is easy to misplace: say what was added, with Undo right there
    if (touch) {
      const sc = opts.renderer()?.drawnScore;
      const k = sc ? keyAt(sc, s.measure) : null;
      useSheetUi.getState().set({ added: { label: `${pitchLabel(s.midi, k?.fifths ?? 0, k?.minorTonic)} · ${lengthName(len)}${replaced ? ` · replaced ${replaced} note${replaced === 1 ? '' : 's'}` : ''}`, past: useStudio.getState().past.length, at: performance.now() } });
    }
  };
  const clearPress = () => {
    clearTimeout(pressTimer.current);
    pressTimer.current = 0;
  };
  /** A long press on a note (touch): select it and open the action sheet. */
  const longPress = (d: Down) => {
    const r = opts.renderer();
    if (down.current !== d || d.moved || !r || !d.hit) return;
    const h = d.hit;
    const all = r.noteHits();
    const chordIds = [...new Set(all.filter((o) => o.measure === h.measure && o.pos === h.pos && o.staff === h.staff).flatMap((o) => o.ids))];
    const barIds = [...new Set(all.filter((o) => o.measure === h.measure).flatMap((o) => o.ids))];
    const st = useStudio.getState();
    if (!h.ids.every((id) => st.selection.has(id))) st.select(h.ids);
    d.mode = 'done';
    pressedAt.current = performance.now();
    navigator.vibrate?.(12);
    useSheetUi.getState().set({ menu: { x: d.cx, y: d.cy, touch: true, chordIds, barIds }, chips: [] });
  };
  /** A long press on the paper of a bar (touch): select the bar and open the bar tools. */
  const longPressBar = (d: Down) => {
    const r = opts.renderer();
    if (down.current !== d || d.moved || !r) return;
    const m = barUnder(r, d);
    if (m === null) return;
    d.mode = 'done';
    pressedAt.current = performance.now();
    navigator.vibrate?.(12);
    useSheetOverlay.getState().set({ ghost: null });
    selectBar(m);
    useSheetUi.getState().set({ barsSheet: true, picker: null });
  };
  /** Chips for notes close together under the pointer (repeated taps cycle through them). */
  const pick = (hits: NoteHit[], p: { x: number; y: number }, touch: boolean): NoteHit | null => {
    if (!hits.length) {
      useSheetUi.getState().set({ chips: [] });
      return null;
    }
    const d0 = Math.hypot(p.x - hits[0].cx, (p.y - hits[0].cy) * 1.5);
    const close = hits.filter((h) => Math.hypot(p.x - h.cx, (p.y - h.cy) * 1.5) - d0 <= 6);
    const uniq = close.filter((h, i) => close.findIndex((o) => o.key === h.key) === i);
    useSheetUi.getState().set({ chips: uniq.length > 1 ? uniq.map((h) => ({ ids: h.ids, label: pitchLabel(h.midi) })) : [] });
    if (touch && uniq.length > 1) {
      const lt = lastTap.current;
      const again = lt && Math.hypot(lt.x - p.x, lt.y - p.y) < 10 && performance.now() - lt.at < 1500;
      const i = again ? (lt!.i + 1) % uniq.length : 0;
      lastTap.current = { x: p.x, y: p.y, at: performance.now(), i };
      return uniq[i];
    }
    return uniq[0];
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!opts.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const r = opts.renderer();
    const p = local(e);
    if (!r || !p) return;
    const touch = e.pointerType === 'touch';
    const ui = useSheetUi.getState();
    if (ui.menu) ui.set({ menu: null });
    if (touch) {
      touches.current.add(e.pointerId);
      if (touches.current.size > 1) {
        // two fingers: a pinch (SheetMusicView zooms), never a tap or a long press
        clearPress();
        down.current = null;
        useSheetOverlay.getState().set({ ghost: null });
        return;
      }
    }
    const base: Down = { x: p.x, y: p.y, cx: e.clientX, cy: e.clientY, t: performance.now(), type: e.pointerType, hit: null, moved: false, mode: 'tap', additive: e.shiftKey || e.ctrlKey || e.metaKey };
    // a click on a bar's number area selects the bar (Shift: from the first one selected)
    if (!touch && !r.notesAt(p.x, p.y, e.pointerType).length) {
      const bm = barHeadAt(r, p);
      if (bm !== null && !markUnder(r, p.x, p.y, e.pointerType)) {
        selectBar(bm, e.shiftKey);
        useSheetOverlay.getState().set({ ghost: null, barHover: null });
        down.current = null;
        e.preventDefault();
        return;
      }
    }
    if (ui.addMode) {
      // a click right on a notehead selects that note and puts the cursor after it (a tap: on release)
      const on = headAt(r, p);
      if (on && !touch) {
        selectForWrite(on);
        down.current = null;
        e.preventDefault();
        return;
      }
      const d: Down = { ...base, mode: 'add' };
      down.current = d;
      if (touch) {
        clearPress();
        pressTimer.current = window.setTimeout(() => longPressBar(d), 550);
        return;
      }
      const s = r.slotAt(p.x, p.y);
      useSheetOverlay.getState().set({ ghost: ghostAt(s) });
      return;
    }
    // a mouse or pen on an end of the selected hairpin or pedal drags that end
    const sel = useStudio.getState().markSel;
    if (!touch && sel && (sel.startsWith('pedal:') || sel.startsWith('m'))) {
      const ctx = sheetCtx();
      const h = ctx ? r.markHits(barMarkRefs(ctx)).find((x) => markSelOfHit(ctx, x.id) === sel) : null;
      const kind = ctx && sel.startsWith('m') ? ctx.song.arrangements[ctx.level].marks?.find((m) => m.id === sel)?.kind : 'pedal';
      if (h && (kind === 'wedge' || kind === 'pedal') && p.y >= h.y0 - 6 && p.y <= h.y1 + 6) {
        const which = Math.abs(p.x - h.x0) <= 10 ? 'start' : Math.abs(p.x - h.x1) <= 10 ? 'end' : null;
        if (which) {
          down.current = { ...base, mode: 'markEnd', end: { which, y: (h.y0 + h.y1) / 2 } };
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          e.preventDefault();
          return;
        }
      }
    }
    const hits = r.notesAt(p.x, p.y, e.pointerType);
    if (touch) {
      // touch never drags notes: decide on release (or after a long press)
      const d: Down = { ...base, hit: hits[0] ?? null };
      down.current = d;
      clearPress();
      pressTimer.current = d.hit ? window.setTimeout(() => longPress(d), 500) : window.setTimeout(() => longPressBar(d), 550);
      return;
    }
    const hit = pick(hits, p, false);
    if (hit) {
      const st = useStudio.getState();
      if (base.additive) st.select(hit.ids, true);
      else if (!hit.ids.every((id) => st.selection.has(id))) st.select(hit.ids);
      down.current = { ...base, hit, mode: 'note' };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      e.preventDefault();
    } else {
      const mark = markUnder(r, p.x, p.y, e.pointerType);
      if (mark) {
        useStudio.getState().selectMark(mark);
        useSheetUi.getState().set({ chips: [] });
        down.current = null;
        e.preventDefault();
        return;
      }
      down.current = { ...base, mode: 'marquee' };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
  };

  /** The drag target of a selected note: diatonic steps (or semitones) and divisions. */
  const dragTarget = (d: Down, p: { x: number; y: number }, alt: boolean) => {
    const r = opts.renderer();
    const s = r?.drawnScore;
    const h = d.hit!;
    const box = r?.box(h.measure);
    const gap = box?.gap ?? 10;
    const steps = Math.round((d.y - p.y) / (gap / 2));
    let delta = 0;
    const slot = r?.slotAt(p.x, h.cy);
    if (slot && s) delta = slot.pos - h.pos;
    let midi = h.midi;
    if (alt) midi += steps;
    const k = s ? keyAt(s, h.measure) : null;
    if (!alt) for (let i = 0; i < Math.abs(steps); i++) midi = stepInKey(midi, steps > 0 ? 1 : -1, k?.fifths ?? 0, k?.minorTonic);
    return { steps, delta, midi, gap, x: slot?.x ?? h.cx, y: h.cy - steps * (gap / 2) };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!opts.enabled) return;
    const p = local(e);
    const r = opts.renderer();
    if (!p || !r) return;
    const d = down.current;
    const ui = useSheetUi.getState();
    if (!d) {
      if (e.pointerType === 'touch') return;
      // over a bar number area: that bar would be selected
      const bm = r.notesAt(p.x, p.y, e.pointerType).length ? null : barHeadAt(r, p);
      const ov = useSheetOverlay.getState();
      if (bm !== ov.barHover) ov.set({ barHover: bm });
      // Add mode hover: the note that a click would place
      if (ui.addMode) {
        const s = bm === null ? r.slotAt(p.x, p.y) : null;
        ov.set({ ghost: ghostAt(s) });
      }
      return;
    }
    const dist = Math.hypot(e.clientX - d.cx, e.clientY - d.cy);
    if (d.type === 'touch') {
      if (dist >= 8) {
        d.moved = true;
        clearPress();
      }
      return;
    }
    if (!d.moved && dist < 4) return;
    d.moved = true;
    if (d.mode === 'note' && d.hit) {
      const tg = dragTarget(d, p, e.altKey);
      const s = r.drawnScore;
      useSheetOverlay.getState().set({
        ghost: { x: tg.x, y: tg.y, label: `${pitchLabel(tg.midi, s ? keyAt(s, d.hit.measure).fifths : 0, s ? keyAt(s, d.hit.measure).minorTonic : undefined)}`, staffTop: tg.y, gap: tg.gap, steps: 0 },
      });
    } else if (d.mode === 'marquee') {
      useSheetOverlay.getState().set({ marquee: { x0: d.x, y0: d.y, x1: p.x, y1: p.y } });
    } else if (d.mode === 'markEnd' && d.end) {
      const h = useSheetOverlay.getState().ring;
      if (h) useSheetOverlay.getState().set({ ring: d.end.which === 'start' ? { ...h, x0: Math.min(p.x, h.x1 - 4) } : { ...h, x1: Math.max(p.x, h.x0 + 4) } });
    } else if (d.mode === 'add') {
      const s = r.slotAt(p.x, p.y);
      useSheetOverlay.getState().set({ ghost: ghostAt(s) });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') touches.current.delete(e.pointerId);
    clearPress();
    const d = down.current;
    down.current = null;
    if (!opts.enabled || !d || d.mode === 'done') return;
    const p = local(e);
    const r = opts.renderer();
    const ov = useSheetOverlay.getState();
    if (!p || !r) return;
    const st = useStudio.getState();
    if (d.type === 'touch') {
      ov.set({ ghost: null });
      const tap = !d.moved && performance.now() - d.t < 450 && Math.hypot(e.clientX - d.cx, e.clientY - d.cy) < 8;
      if (!tap) return;
      if (d.mode === 'add') {
        const on = headAt(r, p);
        if (on) return selectForWrite(on);
        const s = r.slotAt(p.x, p.y);
        if (s) addAt(s, true);
        return;
      }
      const hit = pick(r.notesAt(p.x, p.y, 'touch'), p, true);
      const mark = hit ? null : markUnder(r, p.x, p.y, 'touch');
      const more = useSheetUi.getState().selectMore;
      if (hit && more) {
        // "Select more": a tap adds the note, or takes a selected one out
        if (hit.ids.every((id) => st.selection.has(id))) useStudio.setState({ selection: new Set([...st.selection].filter((id) => !hit.ids.includes(id))) });
        else st.select(hit.ids, true);
      } else if (hit) st.select(hit.ids);
      else if (mark) st.selectMark(mark);
      else if (more) return;
      else {
        st.clearSelection();
        const t = r.timeAtPoint(p.x, p.y);
        if (t !== null) opts.onSeek(t);
      }
      return;
    }
    if (d.mode === 'add') {
      const s = r.slotAt(p.x, p.y);
      ov.set({ ghost: null });
      if (s) addAt(s);
      return;
    }
    if (d.mode === 'markEnd' && d.end) {
      const s = d.moved ? r.slotAt(p.x, d.end.y) : null;
      const sel = st.markSel;
      if (s && sel) {
        const sc = r.drawnScore;
        // an end at the far edge of a measure means the bar line
        const pos = d.end.which === 'end' && sc && p.x > (r.box(s.measure)?.x ?? 0) + (r.box(s.measure)?.w ?? 0) - 8 ? sc.time.measureStart(s.measure + 1) : s.pos;
        runMarkEdit((c) => resizeMarkOp(c, sel, d.end!.which, pos), { coalesceKey: `sheet-drag-${++dragSeq}` });
      }
      return;
    }
    if (d.mode === 'note') {
      ov.set({ ghost: null });
      if (!d.moved) {
        // a plain click on a note of a larger selection selects just it
        if (!d.additive && d.hit && st.selection.size > d.hit.ids.length) st.select(d.hit.ids);
        return;
      }
      const tg = dragTarget(d, p, e.altKey);
      const by = e.altKey ? { semis: tg.steps, delta: tg.delta } : { steps: tg.steps, delta: tg.delta };
      if (runSheetEdit((c) => shiftOp(c, st.selection, by), { coalesceKey: `sheet-drag-${++dragSeq}` }) && tg.steps) audition([tg.midi]);
      return;
    }
    if (d.mode === 'marquee') {
      const m = ov.marquee;
      ov.set({ marquee: null });
      if (d.moved && m) {
        st.select(r.marquee(m.x0, m.y0, m.x1, m.y1), d.additive);
        return;
      }
      // a click on empty paper: clear the selection and jump there
      if (!d.additive) st.clearSelection();
      useSheetUi.getState().set({ chips: [] });
      const t = r.timeAtPoint(p.x, p.y);
      if (t !== null) opts.onSeek(t);
    }
  };

  const onPointerLeave = () => {
    if (!down.current) useSheetOverlay.getState().set({ ghost: null, barHover: null });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!opts.enabled || useSheetUi.getState().addMode) return;
    const p = local(e);
    const r = opts.renderer();
    if (!p || !r) return;
    const hits = r.notesAt(p.x, p.y, 'mouse');
    if (hits.length) {
      // the whole chord
      const h = hits[0];
      const ids = r.noteHits().filter((o) => o.measure === h.measure && o.pos === h.pos && o.staff === h.staff).flatMap((o) => o.ids);
      useStudio.getState().select(ids);
      return;
    }
    const s = r.slotAt(p.x, p.y);
    if (s) addAt(s);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    if (!opts.enabled) return;
    e.preventDefault();
    // a long press on a touch screen: the action sheet is already open (or the press was on paper)
    const pt = (e.nativeEvent as PointerEvent).pointerType;
    if (pt === 'touch' || touches.current.size || performance.now() - pressedAt.current < 1000) return;
    const p = local(e);
    const r = opts.renderer();
    if (p && r) {
      const h = r.notesAt(p.x, p.y, 'mouse')[0];
      const st = useStudio.getState();
      if (h && !h.ids.every((id) => st.selection.has(id))) st.select(h.ids);
    }
    useSheetUi.getState().set({ menu: { x: e.clientX, y: e.clientY } });
  };

  const onPointerCancel = (e?: React.PointerEvent) => {
    if (e?.pointerType === 'touch') touches.current.delete(e.pointerId);
    clearPress();
    down.current = null;
    useSheetOverlay.getState().set({ ghost: null, marquee: null });
  };

  return { onPointerDown, onPointerMove, onPointerUp, onPointerLeave, onDoubleClick, onContextMenu, onPointerCancel, seekPlayer: (t: number) => getPlayer().seek(Math.max(0, t)) };
}
