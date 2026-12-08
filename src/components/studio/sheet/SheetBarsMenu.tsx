/**
 * The bar tools (sheetBars.ts): a "Bars" menu in the computer's edit bar, and a sheet of big buttons
 * above the phone dock. Both list the same tools; the time-changing ones say why when they are off.
 */
import { useEffect, useMemo, useRef } from 'react';
import { ChevronDown, Rows3 } from 'lucide-react';
import { buildSheet } from '../../../lib/sheet';
import { barsLabel, type BarHands } from '../../../lib/sheet/bars';
import type { SheetCtx } from '../../../lib/sheet/edit';
import { useSheetUi } from '../../../state/sheetUi';
import { useStudio } from '../../../state/studioStore';
import { cn } from '../../ui';
import { barToolBlock, selectBar, selectedBars, sheetBars, targetBar } from './sheetBars';

interface Item {
  id: string;
  label: string;
  keys?: string;
  run: () => unknown;
  off?: string | null;
}

function useBarCtx(): SheetCtx | null {
  const song = useStudio((s) => s.song);
  const level = useStudio((s) => s.difficulty);
  const arr = song?.arrangements[level];
  return useMemo(() => (song && arr ? { song, level, score: buildSheet(song, level) } : null), [song, level, arr]);
}

/** Shorter names on the phone's buttons. */
const PHONE_LABEL: Record<string, string> = {
  copy: 'Copy',
  cut: 'Cut',
  paste: 'Paste',
  'paste-left': 'Paste to L',
  'paste-right': 'Paste to R',
  'paste-up': 'Paste oct. up',
  'paste-down': 'Paste oct. down',
  'paste-left-down': 'To L, oct. down',
  'paste-right-up': 'To R, oct. up',
  repeat: 'Repeat',
  'insert-before': 'Insert before',
  'insert-after': 'Insert after',
  clear: 'Clear',
  delete: 'Delete',
};

function items(ctx: SheetCtx | null, hasClip: boolean): Item[][] {
  const noClip = hasClip ? null : 'Copy bars first.';
  return [
    [
      { id: 'copy', label: 'Copy bars', keys: 'Ctrl/⌘+C', run: sheetBars.copy },
      { id: 'cut', label: 'Cut bars', keys: 'Ctrl/⌘+X', run: sheetBars.cut },
      { id: 'paste', label: 'Paste', keys: 'Ctrl/⌘+V', run: () => sheetBars.paste(), off: noClip },
    ],
    [
      { id: 'paste-left', label: 'Paste to left hand', run: () => sheetBars.paste({ hand: 'L' }), off: noClip },
      { id: 'paste-right', label: 'Paste to right hand', run: () => sheetBars.paste({ hand: 'R' }), off: noClip },
      { id: 'paste-up', label: 'Paste an octave up', run: () => sheetBars.paste({ octave: 1 }), off: noClip },
      { id: 'paste-down', label: 'Paste an octave down', run: () => sheetBars.paste({ octave: -1 }), off: noClip },
      { id: 'paste-left-down', label: 'Paste to left hand, an octave down', run: () => sheetBars.paste({ hand: 'L', octave: -1 }), off: noClip },
      { id: 'paste-right-up', label: 'Paste to right hand, an octave up', run: () => sheetBars.paste({ hand: 'R', octave: 1 }), off: noClip },
    ],
    [
      { id: 'repeat', label: 'Repeat bars', keys: 'R', run: sheetBars.repeat, off: barToolBlock(ctx, 'repeat') },
      { id: 'insert-before', label: 'Insert a bar before', run: () => sheetBars.insert('before'), off: barToolBlock(ctx, 'insertBefore') },
      { id: 'insert-after', label: 'Insert a bar after', run: () => sheetBars.insert('after'), off: barToolBlock(ctx, 'insertAfter') },
      { id: 'clear', label: 'Clear bars', keys: 'Del', run: sheetBars.clear },
      { id: 'delete', label: 'Delete bars', run: sheetBars.remove, off: barToolBlock(ctx, 'delete') },
    ],
  ];
}

/** What the tools work on: "Bars 1–2" (selected) or "Bar 3 (cursor)". */
function scopeLabel(ctx: SheetCtx | null): string {
  if (!ctx) return '';
  const sel = selectedBars(ctx);
  if (sel) return `${barsLabel(ctx, sel)} selected`;
  const m = Math.min(ctx.score.measureCount - 1, targetBar(ctx));
  return `${barsLabel(ctx, { from: m, to: m })} (${useSheetUi.getState().addMode ? 'cursor' : 'here'})`;
}

function HandsChoice({ dock }: { dock: boolean }) {
  const h = useSheetUi((s) => s.barHands);
  const set = useSheetUi((s) => s.set);
  const opts: [BarHands, string][] = [
    ['both', 'Both hands'],
    ['R', 'Right only'],
    ['L', 'Left only'],
  ];
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Hands">
      {opts.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={h === v}
          onClick={() => set({ barHands: v })}
          onPointerDown={(e) => e.pointerType === 'mouse' && e.preventDefault()}
          className={cn('focus-ring flex-1 rounded-lg px-1.5 font-medium whitespace-nowrap', dock ? 'h-11 text-[13px]' : 'h-8 text-[12px]', h === v ? 'bg-accent-500/25 text-accent-100 ring-1 ring-accent-500/50' : 'bg-ink-800 text-ink-200 hover:bg-ink-700')}
          data-testid={`sheet-bars-hands-${v}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** The computer's "Bars" button and its menu. */
export function BarsMenuButton() {
  const open = useSheetUi((s) => s.barsMenu);
  const set = useSheetUi((s) => s.set);
  const clip = useSheetUi((s) => s.clip);
  useSheetUi((s) => s.barSel);
  useSheetUi((s) => s.barHands);
  const ctx = useBarCtx();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && set({ barsMenu: false });
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open, set]);
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled])')?.focus();
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled])') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    const go = (j: number) => btns[(j + btns.length) % btns.length]?.focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? btns.length - 1 : i - 1);
    else if (e.key === 'Escape') set({ barsMenu: false });
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <span ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Bar tools: copy, paste, repeat, insert, delete"
        onPointerDown={(e) => e.pointerType === 'mouse' && e.preventDefault()}
        onClick={() => set({ barsMenu: !open })}
        className={cn('focus-ring inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-[12.5px] font-medium', open ? 'bg-accent-500/25 text-accent-200' : 'text-ink-100 hover:bg-ink-700/70')}
        data-testid="sheet-bars-menu"
      >
        <Rows3 size={15} />
        Bars
        <ChevronDown size={13} />
      </button>
      {open && (
        <div role="menu" aria-label="Bar tools" onKeyDown={onKey} className="panel absolute top-full left-0 z-50 mt-1 w-[260px] p-1.5 shadow-2xl" data-testid="sheet-bars-panel">
          <div className="flex items-center justify-between px-2 pt-0.5 pb-1.5 text-[11.5px] text-ink-300">
            <span data-testid="sheet-bars-scope">{scopeLabel(ctx)}</span>
            {clip && <span className="truncate pl-2 text-ink-400">Copied: {clip.label.replace(/^B/, 'b')}</span>}
          </div>
          <div className="px-1 pb-1.5">
            <HandsChoice dock={false} />
          </div>
          {items(ctx, !!clip).map((group, gi) => (
            <div key={gi} className={cn(gi > 0 && 'mt-1 border-t border-ink-700 pt-1')}>
              {group.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  role="menuitem"
                  aria-disabled={it.off ? true : undefined}
                  title={it.off ?? undefined}
                  onClick={() => {
                    if (it.off) return;
                    set({ barsMenu: false });
                    it.run();
                  }}
                  className="flex h-8 w-full items-center justify-between rounded-md px-2 text-left text-[13px] text-ink-100 outline-none hover:bg-ink-700 focus:bg-ink-700 aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
                  data-testid={`sheet-bars-${it.id}`}
                >
                  {it.label}
                  {it.keys && <span className="font-mono text-[10.5px] text-ink-400">{it.keys}</span>}
                </button>
              ))}
            </div>
          ))}
          <p className="px-2 pt-1.5 text-[11px] leading-snug text-ink-400">Click a bar number to select it; Shift+click for more bars. Paste goes to the cursor’s bar.</p>
        </div>
      )}
    </span>
  );
}

/** The phone's sheet of bar tools (above the dock; a long press on a bar opens it too). */
export function BarsSheet() {
  const set = useSheetUi((s) => s.set);
  const clip = useSheetUi((s) => s.clip);
  useSheetUi((s) => s.barSel);
  useSheetUi((s) => s.barHands);
  const ctx = useBarCtx();
  const sel = ctx ? selectedBars(ctx) : null;
  const btn = 'focus-ring flex h-11 items-center justify-center rounded-lg bg-ink-800 px-2 text-[13px] font-medium text-ink-100 active:bg-ink-700 aria-disabled:opacity-35';
  return (
    <div className="flex flex-col gap-1.5 border-b border-ink-800 px-2 pt-1 pb-2" data-testid="sheet-bars-panel" role="region" aria-label="Bar tools">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-200" data-testid="sheet-bars-scope">
          {scopeLabel(ctx)}
          {clip ? ` · copied: ${clip.label.replace(/^B/, 'b')}` : ''}
        </span>
        <button
          type="button"
          className={cn(btn, 'shrink-0')}
          style={{ touchAction: 'manipulation' }}
          onClick={() => {
            if (!ctx) return;
            const m = Math.min(ctx.score.measureCount - 1, sel ? sel.to + 1 : targetBar(ctx));
            selectBar(m, !!sel);
          }}
          data-testid="sheet-bars-select"
        >
          {sel ? '+1 bar' : 'Select bar'}
        </button>
        <button type="button" className={cn(btn, 'shrink-0')} style={{ touchAction: 'manipulation' }} onClick={() => set({ barsSheet: false })} data-testid="sheet-bars-close">
          Close
        </button>
      </div>
      <HandsChoice dock />
      <div className="grid grid-cols-4 gap-1">
        {items(ctx, !!clip)
          .flat()
          // the paste variants show once something is copied (keeps the sheet short)
          .filter((it) => clip || !it.id.startsWith('paste-'))
          .map((it) => (
            <button
              key={it.id}
              type="button"
              aria-disabled={it.off ? true : undefined}
              aria-label={it.off ? `${it.label}. ${it.off}` : it.label}
              onClick={() => !it.off && it.run()}
              className={cn(btn, 'leading-tight')}
              style={{ touchAction: 'manipulation' }}
              data-testid={`sheet-bars-${it.id}`}
            >
              {PHONE_LABEL[it.id] ?? it.label}
            </button>
          ))}
      </div>
    </div>
  );
}
