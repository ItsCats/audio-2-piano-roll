/**
 * Bar tools on the open song (lib/sheet/bars.ts): the bar selection, the app's clipboard and the
 * tools, each one undo step. Shared by the keyboard (state/sheetKeys.ts), the desktop "Bars" menu
 * and the phone's bar sheet.
 */
import type { Hand } from '../../../lib/music/types';
import type { SheetCtx } from '../../../lib/sheet/edit';
import { barsLabel, barTimeBlock, clampRange, clearBars, copyBars, deleteBars, insertBars, pasteBars, repeatBars, type BarEdit, type BarRange } from '../../../lib/sheet/bars';
import { markSheetEdited, sheetCtx } from '../../../state/sheetEdit';
import { useSheetUi } from '../../../state/sheetUi';
import { useStudio } from '../../../state/studioStore';
import { getPlayer } from '../../../state/playback';
import { toast } from '../../../state/toastStore';
import { writeState } from './sheetWrite';

const keyOf = (ctx: SheetCtx) => `${ctx.song.id}:${ctx.level}`;

/** The selected bars of the open song and level, inside its bars (null: none). */
export function selectedBars(ctx: SheetCtx | null = sheetCtx()): BarRange | null {
  const b = useSheetUi.getState().barSel;
  if (!ctx || !b || b.key !== keyOf(ctx)) return null;
  return clampRange(ctx, b);
}

/** Selects bar m (`extend`: from the first bar selected to m, as Shift+click). Notes are unselected. */
export function selectBar(m: number, extend = false): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const cur = useSheetUi.getState().barSel;
  const from = extend && cur && cur.key === keyOf(ctx) ? cur.from : m;
  useSheetUi.getState().set({ barSel: { key: keyOf(ctx), from, to: m }, chips: [], menu: null });
  const st = useStudio.getState();
  if (st.selection.size || st.markSel) useStudio.setState({ selection: new Set(), markSel: null });
}

export const clearBarSelection = () => useSheetUi.getState().barSel && useSheetUi.getState().set({ barSel: null });

/**
 * The bar the bar tools work on when none is selected, and where Paste goes: in Write mode the
 * cursor's bar; else the selected bars, the bar of the selected notes, or the playback position's.
 */
export function targetBar(ctx: SheetCtx, forPaste = false): number {
  const ui = useSheetUi.getState();
  const t = ctx.score.time;
  const last = ctx.score.measureCount - 1;
  if (ui.addMode) return t.measureOf(writeState(ctx)[ui.writeHand]);
  const sel = selectedBars(ctx);
  if (sel) return sel.from;
  const st = useStudio.getState();
  const notes = ctx.song.arrangements[ctx.level].notes.filter((n) => st.selection.has(n.id));
  if (notes.length) return Math.min(...notes.map((n) => t.measureOf(t.toPos(n.start) + 1e-6)));
  const m = t.measureOf(Math.max(0, t.toPos(getPlayer().getTime()) + 1e-6));
  return forPaste ? m : Math.min(last, m);
}

/** The bars the tools work on: the selection, else the target bar. */
function workBars(ctx: SheetCtx): BarRange {
  return selectedBars(ctx) ?? { from: Math.min(ctx.score.measureCount - 1, targetBar(ctx)), to: Math.min(ctx.score.measureCount - 1, targetBar(ctx)) };
}

const hands = () => useSheetUi.getState().barHands;

/** Runs a bar tool as one undo step: the song, then the selection (notes and bars). */
function run(ctx: SheetCtx, res: BarEdit | null): boolean {
  if (!res) return false;
  markSheetEdited();
  useStudio.getState().editSong(() => res.patch);
  // the bars stay selected (not their notes): the next bar tool works on them
  useStudio.setState({ selection: new Set(), markSel: null });
  const key = keyOf(ctx);
  useSheetUi.getState().set({ barSel: res.bars ? { key, from: res.bars.from, to: res.bars.to } : null, barsMenu: false });
  return true;
}

// selecting notes (or a marking) ends the bar selection
useStudio.subscribe((s, prev) => {
  if ((s.selection !== prev.selection && s.selection.size) || (s.markSel && s.markSel !== prev.markSel)) clearBarSelection();
});

const handWord = (h: 'both' | Hand) => (h === 'both' ? '' : h === 'R' ? ' (right hand)' : ' (left hand)');

export const sheetBars = {
  /** Copy the bars (Ctrl/⌘+C). */
  copy: (): boolean => {
    const ctx = sheetCtx();
    if (!ctx) return false;
    const r = workBars(ctx);
    const clip = copyBars(ctx, r, hands());
    const label = `${barsLabel(ctx, r)}${handWord(clip.hands)}`;
    useSheetUi.getState().set({ clip: { clip, label }, barSel: { key: keyOf(ctx), from: r.from, to: r.to }, barsMenu: false });
    toast.info(`Copied ${label.replace(/^B/, 'b')}`, 'Paste goes to the cursor’s bar (Ctrl/⌘+V).');
    return true;
  },
  /** Cut: copy, then clear the bars (Ctrl/⌘+X). */
  cut: (): boolean => {
    const ctx = sheetCtx();
    if (!ctx) return false;
    const r = workBars(ctx);
    const clip = copyBars(ctx, r, hands());
    const label = `${barsLabel(ctx, r)}${handWord(clip.hands)}`;
    useSheetUi.getState().set({ clip: { clip, label } });
    run(ctx, clearBars(ctx, r, hands()));
    toast.info(`Cut ${label.replace(/^B/, 'b')}`, 'Paste puts them back where the cursor is (Ctrl/⌘+V).');
    return true;
  },
  /** Paste at the cursor's bar (to one hand, octaves up or down). */
  paste: (o: { hand?: Hand; octave?: number } = {}): boolean => {
    const ctx = sheetCtx();
    const c = useSheetUi.getState().clip;
    if (!ctx) return false;
    if (!c) {
      toast.info('Nothing copied yet', 'Select bars and copy them first (Ctrl/⌘+C).');
      return false;
    }
    const at = targetBar(ctx, true);
    return run(ctx, pasteBars(ctx, c.clip, { at, ...o }));
  },
  repeat: (): boolean => timeTool('repeat', (ctx, r) => repeatBars(ctx, r, hands())),
  insert: (where: 'before' | 'after', count = 1): boolean => timeTool(where === 'before' ? 'insertBefore' : 'insertAfter', (ctx, r) => insertBars(ctx, where === 'before' ? r.from : r.to, count, where)),
  remove: (): boolean => timeTool('delete', (ctx, r) => deleteBars(ctx, r)),
  clear: (): boolean => {
    const ctx = sheetCtx();
    if (!ctx) return false;
    const r = workBars(ctx);
    if (!run(ctx, clearBars(ctx, r, hands()))) {
      toast.info('Those bars are already empty.');
      return false;
    }
    return true;
  },
};

function timeTool(what: 'repeat' | 'insertBefore' | 'insertAfter' | 'delete', op: (ctx: SheetCtx, r: BarRange) => BarEdit | null): boolean {
  const ctx = sheetCtx();
  if (!ctx) return false;
  const r = workBars(ctx);
  const why = barTimeBlock(ctx, what, r);
  if (why) {
    toast.info(why);
    return false;
  }
  return run(ctx, op(ctx, r));
}

/** Why a bar tool is off right now (null: it can be used), for the menus. */
export function barToolBlock(ctx: SheetCtx | null, what: 'repeat' | 'insertBefore' | 'insertAfter' | 'delete'): string | null {
  if (!ctx) return 'No song open.';
  return barTimeBlock(ctx, what, workBars(ctx));
}

/** "Bars 1–2 selected · Ctrl+C copies · R repeats" (null: no bars selected). */
export function barStatus(ctx: SheetCtx, touch: boolean): string | null {
  const r = selectedBars(ctx);
  if (!r) return null;
  const h = useSheetUi.getState().barHands;
  return `${barsLabel(ctx, r)} selected${handWord(h)} · ${touch ? 'tap Bars for copy, paste, repeat' : 'Ctrl/⌘+C copy · Ctrl/⌘+V paste · R repeat · Del clear'}`;
}
