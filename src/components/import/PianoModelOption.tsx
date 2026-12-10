import { useMemo } from 'react';
import { cn, Segmented } from '../ui';
import { useSettings } from '../../state/settingsStore';
import { bandModelAvailable, bandModelChoice, pageBlendEnv, pianoBlendAvailability, pianoBlendChoice, pianoModelChoice, transcriberChoice, useImport, type PianoBlendAvailability, type PresetId } from '../../state/importStore';
import { useSeparationChoice } from './SeparationOption';
import { PIANO_MODEL_IDS, PIANO_MODELS, pianoSpecialistSupport, type PianoModelId, type PianoSpecialistSupport } from '../../lib/pianoSpecialist';
import type { TranscriptionEngine } from '../../lib/transcription/pipeline';
import { COVER_STYLES, coverStyleHint } from '../../lib/music/coverStyles';

/**
 * The piano solo model picker for the "Piano solo" preset (lib/pianoSpecialist): Fast, Normal (the
 * default) or High accuracy. All three run in the browser; browsers that can't run them (no Web Workers or
 * WebAssembly SIMD) use Basic Pitch. The choice is remembered in the import prefs (importStore
 * `pianoModel` / `pianoFast`, pianoModelChoice).
 */
export function usePianoModelChoice(alwaysOffered = false, opts: { preset?: PresetId } = {}): {
  /** the choice is shown (preset "Piano solo") */
  offered: boolean;
  /** the piano solo model picked */
  choice: PianoModelId;
  setChoice: (v: PianoModelId) => void;
  /** the model this import would use */
  transcriber: TranscriptionEngine;
  /** support of the picked model here */
  support: PianoSpecialistSupport;
  /** each model's support here (download size, speed, phone warning) */
  supports: Record<PianoModelId, PianoSpecialistSupport>;
} {
  const global = useSettings((s) => s.detectionPreset) as PresetId;
  const preset = opts.preset ?? global;
  const prefs = useImport((s) => s.prefs);
  const setChoice = useImport((s) => s.setPianoModelChoice);
  const supports = useMemo(
    () => Object.fromEntries(PIANO_MODEL_IDS.map((id) => [id, pianoSpecialistSupport(undefined, undefined, undefined, id)])) as Record<PianoModelId, PianoSpecialistSupport>,
    [],
  );
  const choice = pianoModelChoice(prefs);
  // the Record tab (microphone, usually a piano in the room) offers it whatever the preset
  const transcriber = transcriberChoice(prefs, alwaysOffered ? 'piano' : preset, supports[choice].available);
  return { offered: alwaysOffered || preset === 'piano', choice, setChoice, transcriber, support: supports[choice], supports };
}

/**
 * "Add the high-accuracy piano model" for the "Full song" preset: the piano model blended into the
 * Full song result (transcription/pipeline.ts, music/pianoBlend.ts). Needs in-browser separation,
 * not offered as runnable on memory-constrained devices; remembered in the import prefs
 * (importStore `pianoBlend`, default PIANO_BLEND_DEFAULT).
 */
export function usePianoBlendChoice(opts: { preset?: PresetId; seconds?: number } = {}): {
  offered: boolean;
  checked: boolean;
  setChecked: (v: boolean) => void;
  avail: PianoBlendAvailability;
  downloadMB: number;
  /** the solo piano model's speed estimate here (pianoSpecialistSupport, from the WASM threads) */
  estSecondsPerMinute: number;
} {
  const global = useSettings((s) => s.detectionPreset) as PresetId;
  const preset = opts.preset ?? global;
  const prefs = useImport((s) => s.prefs);
  const setPref = useImport((s) => s.setPianoBlendPref);
  const sep = useSeparationChoice(opts.preset, opts.seconds);
  const support = useMemo(() => pianoSpecialistSupport(), []);
  const browserSeparation = sep.checked && sep.avail.engine === 'browser';
  const avail = useMemo(() => pianoBlendAvailability({ ...pageBlendEnv(browserSeparation), specialist: support.available }), [browserSeparation, support.available]);
  return {
    offered: preset === 'mix',
    checked: pianoBlendChoice(prefs, preset, avail),
    setChecked: setPref,
    avail,
    downloadMB: support.downloadMB,
    estSecondsPerMinute: support.estSecondsPerMinute,
  };
}

/**
 * The blend's added time per minute of song, from the solo model's thread-aware estimate: the blend
 * ran 1.0-1.5x that on the band test song (other stem, 3 threads: 40-57 s per minute vs 38), so 1.2x.
 */
export function blendTimeText(estSecondsPerMinute: number): string {
  const s = Math.max(5, Math.round((estSecondsPerMinute * 1.2) / 5) * 5);
  if (s < 90) return `about ${s} seconds`;
  const halves = Math.round(s / 30);
  return `about ${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} minutes`;
}

/**
 * "Use the band model" for the "Full song" preset (transcription/pipeline.ts bandModel): on by default where the
 * piano worker runs; remembered in the import prefs (importStore `bandModel`, BAND_MODEL_DEFAULT).
 */
export function useBandModelChoice(opts: { preset?: PresetId } = {}): {
  offered: boolean;
  checked: boolean;
  setChecked: (v: boolean) => void;
  available: boolean;
  downloadMB: number;
  estSecondsPerMinute: number;
  /** phones and other memory-constrained devices: songs longer than this might not fit in memory */
  warnAboveSeconds?: number;
  phone?: boolean;
} {
  const global = useSettings((s) => s.detectionPreset) as PresetId;
  const preset = opts.preset ?? global;
  const prefs = useImport((s) => s.prefs);
  const setPref = useImport((s) => s.setBandModelPref);
  const support = useMemo(() => pianoSpecialistSupport(undefined, undefined, undefined, 'cover'), []);
  const available = useMemo(() => bandModelAvailable(), []);
  return {
    offered: preset === 'mix',
    checked: bandModelChoice(prefs, preset, available),
    setChecked: setPref,
    available,
    downloadMB: support.downloadMB,
    estSecondsPerMinute: support.estSecondsPerMinute,
    ...(support.warnAboveSeconds !== undefined ? { warnAboveSeconds: support.warnAboveSeconds } : {}),
    ...(support.phone ? { phone: true } : {}),
  };
}

/**
 * The band model's memory note on phones and other memory-constrained devices (`seconds`: the song's length,
 * when known); undefined elsewhere. The model still runs: the note says what to do if the page reloads.
 */
export function bandModelWarning(support: Pick<PianoSpecialistSupport, 'phone' | 'warnAboveSeconds'>, seconds?: number): string | undefined {
  if (support.warnAboveSeconds === undefined) return undefined;
  const max = Math.round(support.warnAboveSeconds / 60);
  const where = support.phone ? 'this phone’s' : 'this device’s';
  if (seconds !== undefined && seconds > support.warnAboveSeconds) {
    return `This song is ${Math.round(seconds / 60)} minutes long and might not fit in ${where} memory. If the page reloads, untick this to use the older method.`;
  }
  if (seconds !== undefined) return undefined;
  return `Songs over ${max} minutes might not fit in ${where} memory.`;
}

export function BandModelOption({ className, preset, seconds }: { className?: string; preset?: PresetId; seconds?: number }) {
  const { checked, setChecked, available, downloadMB, estSecondsPerMinute, warnAboveSeconds, phone } = useBandModelChoice({ preset });
  const memoryNote = available ? bandModelWarning({ warnAboveSeconds, phone }, seconds) : undefined;
  return (
    <label
      className={cn(
        'flex items-start gap-2.5 rounded-lg border p-3 transition-colors',
        checked ? 'border-accent-500/60 bg-accent-500/[0.07]' : 'border-ink-700 bg-ink-900/60',
        available ? 'cursor-pointer hover:border-ink-600' : 'cursor-not-allowed opacity-50',
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={!available}
        onChange={(e) => setChecked(e.target.checked)}
        className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--color-accent-500)]"
        aria-describedby="band-model-hint"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] font-medium text-ink-50">Use the band model (recommended)</span>
        <span id="band-model-hint" className="flex flex-col gap-0.5 text-[12px] leading-relaxed text-ink-300">
          <span>
            {`Turns the whole band into a piano cover you can play, with the singer’s tune on top and each hand within reach. On our test songs its right hand plays 75% of the tune notes (before: 68%), and Easy follows the singer 58% of the time (before: 44%). Adds ${perMinuteText(estSecondsPerMinute)} per minute of song; downloads ${downloadMB} MB once.`}
          </span>
          {memoryNote && (
            <span className="text-warn" data-testid="band-model-memory">
              {memoryNote}
            </span>
          )}
          {available ? (
            <span className="text-ink-400">Untick to use the older Full song method.</span>
          ) : (
            <span className="text-ink-400">Not available in this browser.</span>
          )}
        </span>
      </span>
    </label>
  );
}

export function PianoBlendOption({ className, preset, seconds }: { className?: string; preset?: PresetId; seconds?: number }) {
  const { checked, setChecked, avail, downloadMB, estSecondsPerMinute } = usePianoBlendChoice({ preset, seconds });
  const unavailable = !avail.available;
  return (
    <label
      className={cn(
        'flex items-start gap-2.5 rounded-lg border p-3 transition-colors',
        checked ? 'border-accent-500/60 bg-accent-500/[0.07]' : 'border-ink-700 bg-ink-900/60',
        unavailable ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:border-ink-600',
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={unavailable}
        onChange={(e) => setChecked(e.target.checked)}
        className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--color-accent-500)]"
        aria-describedby="piano-blend-hint"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] font-medium text-ink-50">Add the high-accuracy piano model</span>
        <span id="piano-blend-hint" className="flex flex-col gap-0.5 text-[12px] leading-relaxed text-ink-300">
          <span>
            {`For instrumental songs (no singing). Blends in what the piano model hears best (keyboard parts, riffs and the notes between the melody) while keeping the Full song melody line and bass. Adds ${blendTimeText(estSecondsPerMinute)} per minute of song on this device; downloads ${downloadMB} MB the first time.`}
          </span>
          {unavailable ? <span className="text-ink-400">{avail.reason}</span> : <span className="text-ink-400">Songs with singing and songs over 10 minutes use the standard Full song result.</span>}
        </span>
      </span>
    </label>
  );
}

/**
 * `alwaysOffered`: the solo option, shown whatever the detection preset (the Record tab, which has no
 * preset picker). `preset`: for this preset instead of the current one ("Analyze again" has its own).
 * `seconds`: the recording's length, when known (the phone warning then says whether it is too long).
 */
export function PianoModelOption({ className, alwaysOffered = false, preset: presetOverride, seconds }: { className?: string; alwaysOffered?: boolean; preset?: PresetId; seconds?: number }) {
  const global = useSettings((s) => s.detectionPreset) as PresetId;
  const preset = presetOverride ?? global;
  if (preset === 'mix' && !alwaysOffered) return <FullSongOptions className={className} preset={presetOverride} seconds={seconds} />;
  return <SoloPianoModelOption className={className} alwaysOffered={alwaysOffered} preset={presetOverride} seconds={seconds} />;
}

/** "Full song": the band model, and the older method's piano-model blend when it is turned off. */
function FullSongOptions({ className, preset, seconds }: { className?: string; preset?: PresetId; seconds?: number }) {
  const band = useBandModelChoice({ preset });
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <BandModelOption preset={preset} seconds={seconds} />
      {band.checked && band.available && <CoverStyleOption />}
      {!band.checked && <PianoBlendOption preset={preset} seconds={seconds} />}
    </div>
  );
}

/** The piano cover's style for a song from the band model (Song.coverStyle; changeable later in the Studio). */
function CoverStyleOption() {
  const value = useImport((s) => s.prefs.coverStyle) ?? 'auto';
  const setValue = useImport((s) => s.setCoverStylePref);
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-ink-700 bg-ink-900/60 p-3" data-testid="import-cover-style">
      <span className="text-[13px] font-medium text-ink-50">Piano cover style</span>
      <div role="radiogroup" aria-label="Piano cover style" className="flex flex-wrap gap-1.5">
        {COVER_STYLES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={value === c.id}
            title={coverStyleHint(c.id, true)}
            onClick={() => setValue(c.id)}
            className={cn(
              'focus-ring h-7 rounded-full border px-3 text-[12px] font-medium transition-colors duration-150',
              value === c.id ? 'border-accent-400/50 bg-accent-500/20 text-accent-300' : 'border-ink-600 text-ink-300 hover:text-ink-100',
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <span className="text-[12px] leading-relaxed text-ink-400">{coverStyleHint(value, true)} You can change it later in the Studio&apos;s Notes tab.</span>
    </div>
  );
}

/** The warning under "High accuracy" where it is not recommended (`seconds`: the recording's length, when known). */
export function pianoModelWarning(support: Pick<PianoSpecialistSupport, 'phone' | 'warnAboveSeconds'>, seconds?: number): string {
  if (seconds !== undefined && support.warnAboveSeconds !== undefined && seconds > support.warnAboveSeconds) {
    const min = Math.round(seconds / 60);
    return support.phone
      ? `May be slow on phones. This song is ${min} minutes long, so it might not work on this phone. Normal is a safer pick.`
      : `May be slow on this device. This song is ${min} minutes long, so it might not work here. Normal is a safer pick.`;
  }
  if (seconds !== undefined && support.warnAboveSeconds !== undefined) {
    const max = Math.round(support.warnAboveSeconds / 60);
    return support.phone
      ? `May be slow on phones. This song is under ${max} minutes, so it should fit in this phone’s memory.`
      : `May be slow on this device. This song is under ${max} minutes, so it should work here.`;
  }
  return support.phone ? 'May be slow on phones. Songs over 6 minutes might not work on phones with little memory.' : 'May be slow on this device. Songs over 6 minutes might not work.';
}

/** "about 10 seconds", "about 1½ minutes": time per minute of song. */
export function perMinuteText(secondsPerMinute: number): string {
  const s = Math.max(5, Math.round(secondsPerMinute / 5) * 5);
  if (s < 90) return `about ${s} seconds`;
  const halves = Math.round(s / 30);
  return `about ${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} minutes`;
}

/** Note accuracy on the 5 MAESTRO test pieces (lib/pianoSpecialist/models.ts), for the hint text. */
const ACCURACY: Record<PianoModelId, string> = { fast: '94%', normal: '96%', high: '98%' };

/** The hint under the picker for `model`. */
export function pianoModelHint(model: PianoModelId, support: Pick<PianoSpecialistSupport, 'downloadMB' | 'estSecondsPerMinute'>): string {
  const time = `${perMinuteText(support.estSecondsPerMinute)} per minute of song on this device`;
  const once = `downloads ${support.downloadMB} MB the first time`;
  if (model === 'fast') return `Quickest, for a fast look. Gets about ${ACCURACY.fast} of notes right on our piano test pieces. Takes ${time}; ${once}.`;
  if (model === 'normal') return `Good for most songs: gets about ${ACCURACY.normal} of notes right on our piano test pieces. Takes ${time}; ${once}.`;
  return `The most accurate (about ${ACCURACY.high} of notes right), but slower: ${time}. Uses more memory; ${once}.`;
}

export function SoloPianoModelOption({ className, alwaysOffered = false, preset, seconds }: { className?: string; alwaysOffered?: boolean; preset?: PresetId; seconds?: number }) {
  const { offered, choice, setChoice, support, supports } = usePianoModelChoice(alwaysOffered, { preset });
  if (!offered) return null;
  return (
    <div className={cn('flex flex-col gap-2 rounded-lg border border-ink-700 bg-ink-900/60 p-3 text-left', className)} data-testid="piano-model-option">
      <span className="text-[13px] font-medium text-ink-50">Piano model</span>
      {!support.available ? (
        <span className="text-[12px] leading-relaxed text-ink-400">{`The piano models don’t work in this browser, so the basic model is used. ${support.reason ?? ''}`.trim()}</span>
      ) : (
        <>
          <Segmented<PianoModelId>
            ariaLabel="Piano model"
            value={choice}
            onChange={setChoice}
            className="self-start"
            options={PIANO_MODEL_IDS.map((id) => ({ value: id, label: PIANO_MODELS[id].label, title: pianoModelHint(id, supports[id]) }))}
          />
          <span id="piano-model-hint" className="flex flex-col gap-0.5 text-[12px] leading-relaxed text-ink-300">
            <span>{pianoModelHint(choice, support)}</span>
            {!support.recommended && <span className="text-warn">{pianoModelWarning(support, seconds)}</span>}
          </span>
        </>
      )}
    </div>
  );
}
