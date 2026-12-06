/**
 * Thumbnail maker (Studio → Export → Thumbnail): a 1280×720 picture for a video — one frame of the
 * piano roll with the song's title on it in a title page style, an optional picture on one side
 * and an optional name along the bottom. Saved as a JPEG under YouTube's 2 MB limit.
 *
 * Everything is drawn on this device; the user's picture never leaves it.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, RotateCcw, Sparkles } from 'lucide-react';
import { Button, ColorInput, Modal, Segmented, Slider, Toggle, cn } from '../ui';
import { PreviewPainter } from '../handcam/previewPainter';
import { useHandFrames, useHeldFrame, useVideoFrame } from '../handcam/hooks';
import { MediaPicker } from './panels/LookPanel';
import { Customize, StyleChip, useAllStyleFonts } from './TitleCardPanel';
import { useCanvasRestored } from './useCanvasRestored';
import { useBackgroundMedia } from './useBackgroundMedia';
import { useDecalImage } from './useDecalImage';
import { useFontEpoch, useTitleFonts } from './useTitleAssets';
import { useStudio } from '../../state/studioStore';
import { useSettings } from '../../state/settingsStore';
import { useThumbnail, type ThumbGlow } from '../../state/thumbnailStore';
import { titleCardSettings } from '../../state/titleCardStore';
import { toast } from '../../state/toastStore';
import { PianoRollRenderer } from '../../lib/render/renderer';
import type { VisualSettings } from '../../lib/render/settings';
import { TITLE_PRESETS } from '../../lib/render/titleCard/presets';
import { textForSong } from '../../lib/render/titleCard/settings';
import { decodeSmall, downscaleUpload, MAX_BG_EDGE } from '../../lib/render/titleCard/assets';
import type { TitleText } from '../../lib/render/titleCard/types';
import { MAX_SIZE, MAX_THUMB_BYTES, MIN_SIZE, THUMB_H, THUMB_W, ThumbnailCache, busiestMoment, drawThumbnail, thumbnailLook, type ThumbPicture, type ThumbPlace } from '../../lib/render/thumbnail';
import { getMedia } from '../../lib/storage/db';
import { downloadBlob, safeFileName } from '../../lib/export/downloads';
import { formatTime } from '../../lib/music/theory';

const inputCls = 'focus-ring h-9 w-full min-w-0 rounded-[10px] border border-ink-600 bg-ink-800 px-2.5 text-[13px] text-ink-50 placeholder:text-ink-500';

function Field({ label, value, onChange, placeholder, testId }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; testId?: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[12.5px] text-ink-200">{label}</span>
      <input className={inputCls} value={value} placeholder={placeholder} maxLength={200} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
    </label>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <span className="text-[11px] font-semibold tracking-[0.08em] text-ink-300 uppercase">{children}</span>;
}

/** The thumbnail always shows the keyboard (the notes land on it). */
const thumbVisual = (v: VisualSettings): VisualSettings => ({ ...v, showKeyboard: true });

/** The user's side picture, decoded small. */
function usePicture(id: string | null, want: boolean): ImageBitmap | null {
  const [state, setState] = useState<{ id: string; bmp: ImageBitmap } | null>(null);
  useEffect(() => {
    if (!id || !want) return;
    let alive = true;
    let bmp: ImageBitmap | null = null;
    void getMedia(id)
      .then((m) => (m && m.kind === 'image' ? decodeSmall(m.blob, MAX_BG_EDGE) : null))
      .catch(() => null)
      .then((b) => {
        if (!b) return;
        if (!alive) return b.close();
        bmp = b;
        setState({ id, bmp: b });
      });
    return () => {
      alive = false;
      bmp?.close();
    };
  }, [id, want]);
  return want && state && state.id === id ? state.bmp : null;
}

/** The user's image inside the letters (title page "My image" letters). */
function useFillImage(id: string | null): ImageBitmap | null {
  return usePicture(id, !!id);
}

export function ThumbnailDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Make a thumbnail" wide>
      {open && <ThumbnailMaker onClose={onClose} />}
    </Modal>
  );
}

function ThumbnailMaker({ onClose }: { onClose: () => void }) {
  const song = useStudio((s) => s.song)!;
  const difficulty = useStudio((s) => s.difficulty);
  const studioVisual = useSettings((s) => s.visual);
  const visual = useMemo(() => thumbVisual(studioVisual), [studioVisual]);
  const t = useThumbnail();
  const songText = t.songs[song.id];
  const hint = useMemo(() => ({ accent: visual.rightColor }), [visual.rightColor]);
  const look = useMemo(() => thumbnailLook(t.look, t.sparkles, hint), [t.look, t.sparkles, hint]);
  const base = textForSong(song, titleCardSettings());
  const title = songText?.title ?? base.title;
  const line2 = songText?.line2 ?? '';
  const textKey = JSON.stringify([title, line2]);
  const text: TitleText = useMemo(() => ({ title, subtitle: line2, composer: '', credit: '', small: '' }), [textKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const texts = useMemo(() => [text], [text]);
  useTitleFonts(look, texts);
  const chipTexts = useMemo(() => [{ title: title || 'Title', subtitle: '', composer: '', credit: '', small: '' }], [title]);
  useAllStyleFonts(true, chipTexts, hint);
  const fonts = useFontEpoch();
  // the name along the bottom uses the style's credit font
  useEffect(() => {
    if (!t.name.trim()) return;
    void import('../../lib/render/titleCard/fonts').then(({ ensureFont }) => ensureFont(look.lines.credit.font, 600, t.name.toUpperCase()));
  }, [t.name, look.lines.credit.font]);

  const bgMedia = useBackgroundMedia(visual.background);
  const decal = useDecalImage(visual.decal);
  const picture = usePicture(t.pictureId, t.picture !== 'none');
  const fillImage = useFillImage(look.fill.kind === 'image' ? look.fill.mediaId : null);

  // the piano-roll renderer (full size: the preview is the saved picture, scaled down on screen)
  const roll = useMemo(() => {
    const c = document.createElement('canvas');
    const r = new PianoRollRenderer(c, visual);
    r.resize(THUMB_W, THUMB_H);
    return { c, r };
    // a new renderer only when the look changes
  }, [visual]);
  const arr = song.arrangements[difficulty];
  useEffect(() => roll.r.setNotes(arr.notes, arr.pedal, song.tempo, song.key), [roll, arr, song.tempo, song.key]);
  useEffect(() => roll.r.setBackgroundMedia(bgMedia.source, bgMedia.kind), [roll, bgMedia.source, bgMedia.kind]);
  useEffect(() => {
    if (decal) roll.r.setDecalImage(decal.source, decal.width, decal.height);
    else roll.r.setDecalImage(null);
  }, [roll, decal]);

  // the hands video under the notes (set up in Export video: it must be lined up with the keys)
  const hv = song.handVideo ?? null;
  const handsReady = !!hv?.calibration;
  const handsOn = t.hands && handsReady;
  const exportSettings = useSettings((s) => s.exportSettings);
  const { frames } = useHandFrames(song, handsOn);
  const span = useMemo(() => Math.max(0.5, roll.r.yToTime(0, 0)), [roll]);
  const auto = useMemo(() => busiestMoment(arr.notes, span, song.duration), [arr.notes, span, song.duration]);
  const time = Math.min(song.duration, Math.max(0, songText?.time ?? auto));
  const frame = useHeldFrame(useVideoFrame(frames, handsOn && hv ? time + hv.offset : null, 60), handsOn && hv ? `${song.id}|${hv.addedAt}|${time}` : '');
  const painter = useMemo(() => new PreviewPainter(THUMB_W), []);
  useEffect(() => () => painter.dispose(), [painter]);

  const cache = useMemo(() => new ThumbnailCache(), []);
  useEffect(() => () => cache.dispose(), [cache]);
  const ref = useRef<HTMLCanvasElement>(null);
  const restored = useCanvasRestored(ref);
  const glowColor = t.glow === 'notes' ? visual.rightColor : t.glow === 'custom' ? t.glowColor : null;
  const opts = useMemo(
    () => ({ place: t.place, picture: t.picture, size: t.size, dim: t.dim, sparkles: t.sparkles, glow: glowColor ? { color: glowColor, strength: t.glowStrength } : null }),
    [t.place, t.picture, t.size, t.dim, t.sparkles, glowColor, t.glowStrength],
  );

  const paint = (target: HTMLCanvasElement) => {
    let hitY: number;
    if (handsOn && hv) {
      // the video export's own composition: the hands video takes the keyboard's place
      painter.paint(roll.c, {
        song,
        difficulty,
        visual,
        settings: { ...exportSettings, resolution: 720, orientation: 'landscape', showKeyboard: true },
        time,
        layout: 'bottom',
        hv,
        frame: frame?.canvas ?? null,
        frameW: frame?.w,
        frameH: frame?.h,
        watermark: null,
        bg: bgMedia.source && bgMedia.kind ? { source: bgMedia.source, kind: bgMedia.kind } : null,
        decal: decal ? { source: decal.source, width: decal.width, height: decal.height } : null,
      });
      hitY = painter.lastHitY;
    } else {
      roll.r.resize(THUMB_W, THUMB_H);
      roll.r.render({ time });
      hitY = roll.r.hitY;
    }
    const ctx = target.getContext('2d');
    if (!ctx) return;
    drawThumbnail(ctx, THUMB_W, THUMB_H, { roll: roll.c, picture, fillImage }, look, text, t.name, opts, hitY, cache);
  };

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const id = requestAnimationFrame(() => {
      if (c.width !== THUMB_W) c.width = THUMB_W;
      if (c.height !== THUMB_H) c.height = THUMB_H;
      try {
        paint(c);
      } catch (e) {
        console.error(e);
      }
    });
    return () => cancelAnimationFrame(id);
    // paint reads everything below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roll, time, look, text, t.name, opts, picture, fillImage, bgMedia.source, decal, fonts, restored, arr, handsOn, frame, exportSettings]);

  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      // the fonts must be in before the final drawing
      const { ensureTitleFonts, ensureFont } = await import('../../lib/render/titleCard/fonts');
      await ensureTitleFonts(look, texts);
      if (t.name.trim()) await ensureFont(look.lines.credit.font, 600, t.name.toUpperCase());
      const c = document.createElement('canvas');
      c.width = THUMB_W;
      c.height = THUMB_H;
      paint(c);
      let blob: Blob | null = null;
      for (const q of [0.92, 0.85, 0.75, 0.6]) {
        blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', q));
        if (blob && blob.size <= MAX_THUMB_BYTES) break;
      }
      c.width = c.height = 1;
      if (!blob) throw new Error('This browser couldn’t make the picture.');
      downloadBlob(blob, `${safeFileName(song.title)} thumbnail.jpg`);
      toast.success('Thumbnail saved', `${THUMB_W}×${THUMB_H} JPEG, ${Math.max(1, Math.round(blob.size / 1024))} KB`);
    } catch (e) {
      toast.error('Couldn’t save the thumbnail', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const setSong = (patch: Parameters<typeof t.setSong>[1]) => t.setSong(song.id, patch);
  const [open, setOpen] = useState(false);
  const customizeId = useId();

  return (
    <div className="flex flex-col lg:flex-row">
      <div className="flex min-w-0 flex-col gap-3 p-4 lg:flex-[1.5]">
        <div className="sticky top-0 z-10 -mx-4 bg-ink-850 px-4 pt-1 pb-2 lg:static lg:mx-0 lg:p-0">
          <div className="flex items-center justify-center rounded-xl bg-[repeating-conic-gradient(#15151b_0_25%,#101014_0_50%)] bg-[length:20px_20px] p-2">
            <canvas ref={ref} role="img" aria-label="Thumbnail preview" data-testid="thumbnail-preview" className="block w-full max-w-full rounded-md shadow-xl ring-1 ring-white/10" style={{ aspectRatio: `${THUMB_W} / ${THUMB_H}` }} />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] text-ink-200">Moment</span>
            <button
              type="button"
              className={cn('focus-ring inline-flex items-center gap-1 rounded text-[11.5px]', songText?.time === undefined ? 'text-ink-400' : 'text-accent-300 hover:text-accent-200')}
              onClick={() => setSong({ time: undefined })}
              disabled={songText?.time === undefined}
              data-testid="thumbnail-busiest"
            >
              <Sparkles size={12} /> {songText?.time === undefined ? 'Busiest moment' : 'Back to the busiest moment'}
            </button>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, song.duration)}
            step={0.05}
            value={time}
            aria-label="Moment in the song"
            aria-valuetext={formatTime(time)}
            className="w-full"
            style={{ ['--fill' as string]: `${(time / Math.max(0.1, song.duration)) * 100}%` }}
            onChange={(e) => setSong({ time: parseFloat(e.target.value) })}
            data-testid="thumbnail-moment"
          />
          <p className="text-[11.5px] text-ink-400">
            {formatTime(time)} · The notes use your Studio look ({difficulty}). Change colors and effects in the Look panel.
          </p>
        </div>
        {/* phones: the Save button sits at the bottom of the settings instead */}
        <div className="hidden lg:block">
          <Button variant="primary" icon={<Download size={15} />} onClick={() => void save()} disabled={saving} data-testid="thumbnail-save">
            {saving ? 'Saving…' : 'Save thumbnail'}
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3 border-t border-ink-700 p-4 lg:max-h-[78vh] lg:flex-1 lg:overflow-y-auto lg:border-t-0 lg:border-l">
        <Heading>Text</Heading>
        <Field label="Title" value={title} onChange={(v) => setSong({ title: v })} testId="thumbnail-title" />
        <Field label="Second line" value={line2} placeholder="e.g. Piano Cover" onChange={(v) => setSong({ line2: v })} />
        <Field label="Name at the bottom" value={t.name} placeholder="e.g. your channel name" onChange={(name) => t.set({ name })} />
        <div className="flex justify-end">
          <button type="button" className="focus-ring inline-flex items-center gap-1 rounded text-[11.5px] text-accent-300 hover:text-accent-200" onClick={() => t.resetSong(song.id)}>
            <RotateCcw size={12} /> Reset to song
          </button>
        </div>

        <Heading>Style</Heading>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Style">
          {TITLE_PRESETS.map((p) => (
            <StyleChip key={p.id} id={p.id} active={t.look.preset === p.id} text={text} hint={hint} fontsVersion={fonts} onClick={() => t.applyPreset(p.id)} />
          ))}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-ink-200">Title position</span>
          <Segmented<ThumbPlace>
            size="sm"
            className="w-full"
            ariaLabel="Title position"
            value={t.place}
            onChange={(place) => t.set({ place })}
            options={[
              { value: 'center', label: 'Middle' },
              { value: 'top', label: 'Top' },
            ]}
          />
        </div>
        <Slider label="Title size" min={MIN_SIZE} max={MAX_SIZE} step={0.05} value={t.size} onChange={(size) => t.set({ size })} format={(x) => `${Math.round(x * 100)}%`} />
        <Slider label="Shade behind the text" min={0} max={0.8} step={0.05} value={t.dim} onChange={(dim) => t.set({ dim })} format={(x) => `${Math.round(x * 100)}%`} />
        <Toggle label="Sparkles" checked={t.sparkles} onChange={(sparkles) => t.set({ sparkles })} />
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-ink-200">Glow around the title</span>
          <Segmented<ThumbGlow>
            size="sm"
            className="w-full"
            ariaLabel="Glow around the title"
            value={t.glow}
            onChange={(glow) => t.set({ glow })}
            options={[
              { value: 'off', label: 'Off' },
              { value: 'notes', label: 'Note color' },
              { value: 'custom', label: 'My color' },
            ]}
          />
        </div>
        {t.glow === 'custom' && <ColorInput label="Glow color" value={t.glowColor} onChange={(glowColor) => t.set({ glowColor })} />}
        {t.glow !== 'off' && <Slider label="Glow strength" min={0.1} max={1} step={0.05} value={t.glowStrength} onChange={(glowStrength) => t.set({ glowStrength })} format={(x) => `${Math.round(x * 100)}%`} />}

        {hv && (
          <>
            <Heading>Hands</Heading>
            {handsReady ? (
              <Toggle label="Show my hands video" hint="Your hands on the keys, as in the video export" checked={t.hands} onChange={(hands) => t.set({ hands })} />
            ) : (
              <p className="text-[12px] text-ink-300">To show your hands, line up your hands video with the keys first: Export video → Hands video → Set up.</p>
            )}
          </>
        )}

        <Heading>Picture</Heading>
        <Segmented<ThumbPicture>
          size="sm"
          className="w-full"
          ariaLabel="Picture"
          value={t.picture}
          onChange={(picture) => t.set({ picture })}
          options={[
            { value: 'none', label: 'None' },
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ]}
        />
        {t.picture !== 'none' && (
          <>
            <MediaPicker kind="image" purpose="thumbnail" what="picture" selectedId={t.pictureId} onSelect={(pictureId) => t.set({ pictureId })} prepare={(f) => downscaleUpload(f)} />
            <p className="text-[11.5px] text-ink-400">Album art or a character works well. Your picture stays on this device. Only use pictures you’re allowed to use.</p>
          </>
        )}

        <div className="rounded-xl border border-ink-700">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={customizeId}
            onClick={() => setOpen((o) => !o)}
            className="focus-ring flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] text-ink-100 hover:bg-ink-800"
          >
            Font and letters
            <span className="text-ink-400" aria-hidden>
              {open ? '−' : '+'}
            </span>
          </button>
          {open && (
            <div id={customizeId} className="flex flex-col gap-3 border-t border-ink-700 p-3">
              <Customize look={t.look} resolved={look} setLook={t.setLook} thumbnail />
              <button type="button" className="focus-ring inline-flex items-center gap-1 self-start rounded text-[11.5px] text-accent-300 hover:text-accent-200" onClick={() => t.applyPreset(t.look.preset)}>
                <RotateCcw size={12} /> Reset style
              </button>
            </div>
          )}
        </div>

        <div className="sticky bottom-0 -mx-4 flex items-center gap-2 border-t border-ink-700 bg-ink-850 px-4 pt-3 pb-1 lg:hidden">
          <Button variant="primary" icon={<Download size={15} />} onClick={() => void save()} disabled={saving} className="flex-1">
            {saving ? 'Saving…' : 'Save thumbnail'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
