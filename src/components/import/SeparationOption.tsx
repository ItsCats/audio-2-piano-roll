import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Server, Cpu } from 'lucide-react';
import { Badge, cn, Segmented } from '../ui';
import { useSettings } from '../../state/settingsStore';
import {
  bandModelAvailable,
  bandModelChoice,
  browserSeparationSupport,
  fastSplitFor,
  separationAvailability,
  separationChoice,
  serverHasStems,
  serverHealth,
  splitterChoice,
  useImport,
  type PresetId,
  type SeparationAvailability,
} from '../../state/importStore';
import { configuredBackendUrl } from '../../lib/backend/client';
import { estimateSeparationMB, formatMemory, separationSupport, spleeterDownloadMB } from '../../lib/separation';
import type { Splitter } from '../../lib/transcription/pipeline';
import { pianoSpecialistSupport, type PianoModelId } from '../../lib/pianoSpecialist';

/**
 * Where "Separate vocals & drums" would run and whether it is ticked for the current detection
 * preset (the user's last choice for that preset, else on for "Full song" when recommended).
 * `presetOverride`: for that preset instead (the Record tab has no preset picker: "piano"; "Analyze
 * again" has its own). `seconds`: the recording's length, when known (a long one is not recommended
 * for this browser, separationSupport).
 */
export function useSeparationChoice(presetOverride?: PresetId, seconds?: number): {
  avail: SeparationAvailability;
  checked: boolean;
  setChecked: (v: boolean) => void;
  preset: PresetId;
  checkingServer: boolean;
  /** the Splitter is offered: "Piano solo", or "Full song" with the band model, separating in this browser */
  splitterOffered: boolean;
  splitter: Splitter;
  setSplitter: (v: Splitter) => void;
  /** this browser separates with the fast split (Spleeter) */
  fast: boolean;
} {
  const current = useSettings((s) => s.detectionPreset) as PresetId;
  const preset = presetOverride ?? current;
  const url = configuredBackendUrl(useSettings((s) => s.backendUrl));
  const prefs = useImport((s) => s.prefs);
  const setPref = useImport((s) => s.setSeparatePref);
  const [server, setServer] = useState<{ url: string; stems: boolean } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void serverHealth(url).then((h) => alive && setServer({ url, stems: serverHasStems(h) }));
    return () => {
      alive = false;
    };
  }, [url]);
  const serverStems = !!url && server?.url === url && server.stems;
  const setSplitter = useImport((s) => s.setSplitterPref);
  // the fast split or SCNet: what separating here takes depends on the Splitter
  const fastHere = fastSplitFor(prefs, preset);
  const browser = useMemo(() => browserSeparationSupport(prefs, preset, seconds), [prefs, preset, seconds]);
  const avail = useMemo(() => separationAvailability(serverStems, browser), [serverStems, browser]);
  const bandOn = useMemo(() => bandModelChoice(prefs, preset, bandModelAvailable()), [prefs, preset]);
  return {
    avail,
    checked: separationChoice(prefs, preset, avail),
    setChecked: (v) => setPref(preset, v, avail.engine),
    preset,
    checkingServer: !!url && server?.url !== url,
    splitterOffered: (bandOn || preset === 'piano') && avail.engine === 'browser',
    splitter: splitterChoice(prefs, undefined, preset),
    setSplitter: (v) => setSplitter(v, preset),
    fast: fastHere && avail.engine === 'browser',
  };
}

/** "a few seconds" / "about 10 seconds" of work per minute of song (the fast split) */
export function fastSplitTime(estSecondsPerMinute: number): string {
  return estSecondsPerMinute <= 6 ? 'a few seconds' : `about ${Math.round(estSecondsPerMinute / 5) * 5} seconds`;
}

/** The hint under the Splitter for `splitter` (`scnetEst`: SCNet's seconds per minute of song here). */
export function splitterHint(splitter: Splitter, scnetEst: number, piano = false): string {
  if (piano)
    return splitter === 'fast'
      ? 'Fast: takes seconds and little memory, and works well on phones. It only removes the singing: drums and bass stay in, so some wrong notes can come from them.'
      : `Best quality: gets clearly more piano notes right, and removes drums and bass too. Takes ${lengthMultiple(scnetEst)} and about 2 GB of memory.`;
  return splitter === 'fast'
    ? 'Fast: takes seconds and little memory, and works well on phones. It only separates the singing.'
    : `Best quality: a bigger model that also separates drums and bass. Takes ${lengthMultiple(scnetEst)} and about 2 GB of memory.`;
}

/** "about N× the song's length", from the measured seconds of work per minute of audio */
export function lengthMultiple(estSecondsPerMinute: number): string {
  const x = Math.max(1, Math.round(estSecondsPerMinute / 60));
  return `about ${x}× the song’s length`;
}
const explainBrowser = (est: number, maxSeconds: number) =>
  `Better melody and fewer false notes on songs with drums or singing; downloads a 13 MB model once and takes ${lengthMultiple(est)}. ` +
  `Memory grows with length (${formatMemory(estimateSeparationMB(240))} for a 4-minute song), so recordings over ${Math.round(maxSeconds / 60)} minutes are transcribed without it`;
const EXPLAIN_SERVER = 'Better melody and fewer false notes on songs with drums or singing; runs on your processing server';

/** "Remove singing and drums" (Piano solo): what it keeps and what it removes */
const PIANO_WHAT = 'Keeps only the piano part: the singing, drums and bass are removed, so they aren’t turned into notes.';
/**
 * …in this browser (`est`: seconds of work per minute of audio). `lowMemory` (phones, small devices):
 * the memory warning below says it already, so the memory and length sentence is left out.
 */
const explainPianoBrowser = (est: number, maxSeconds: number, lowMemory: boolean) =>
  `${PIANO_WHAT} Downloads a 13 MB model once and takes ${lengthMultiple(est)}.` +
  (lowMemory ? '' : ` Memory grows with length (${formatMemory(estimateSeparationMB(240))} for a 4-minute song), so recordings over ${Math.round(maxSeconds / 60)} minutes are transcribed without it.`);
const EXPLAIN_PIANO_SERVER = `${PIANO_WHAT} Runs on your processing server.`;
/** …with the fast split */
const explainPianoFast = (est: number) =>
  `Takes the singing out, so it isn’t turned into notes. Downloads a ${spleeterDownloadMB()} MB model once and takes ${fastSplitTime(est)} per minute of song.`;
/** what it cannot do (always shown under Piano solo) */
export const PIANO_PART_LIMITS = 'Guitars, synths and other instruments stay in: the separation can’t tell them apart from the piano.';

const explainFast = (est: number) =>
  `The right hand follows the singer’s tune, and the band model arranges the rest. Downloads a ${spleeterDownloadMB()} MB model once and takes ${fastSplitTime(est)} per minute of song`;

/**
 * The checkbox's words: "Remove singing and drums" under Piano solo (`piano`; "Remove the singing" with the fast split),
 * "Separate the singing" with the fast split (`fast`), "Separate vocals & drums" elsewhere. `modelEst`: the picked piano solo model's seconds per minute when it runs
 * (it runs after the separation, so the times add up; the memory peak stays the separation's).
 */
export function separationOptionText(o: {
  piano: boolean;
  engine: 'server' | 'browser' | null;
  est: number;
  maxSeconds: number;
  modelEst?: number;
  lowMemory?: boolean;
  reason?: string;
  fast?: boolean;
}): {
  label: string;
  explain: string;
  limits?: string;
  warning?: string;
} {
  const explain = o.piano
    ? o.engine === 'server'
      ? EXPLAIN_PIANO_SERVER
      : o.fast
        ? explainPianoFast(o.est)
        : explainPianoBrowser(o.est + (o.modelEst ?? 0), o.maxSeconds, !!o.lowMemory)
    : o.engine === 'server'
      ? EXPLAIN_SERVER
      : o.fast
        ? explainFast(o.est)
        : explainBrowser(o.est, o.maxSeconds);
  const warning = o.lowMemory ? `May run out of memory on this device. ${o.reason ?? ''}${o.piano && o.modelEst ? ' The piano model runs after it.' : ''}`.replace(/\s+$/, '') : undefined;
  const fast = !!o.fast && o.engine === 'browser';
  const label = o.piano ? (fast ? 'Remove the singing' : 'Remove singing and drums') : fast ? 'Separate the singing' : 'Separate vocals & drums';
  return { label, explain, ...(o.piano ? { limits: PIANO_PART_LIMITS } : {}), ...(warning ? { warning } : {}) };
}

/**
 * `unusedReason`: separation does not apply to this import (shown unticked and disabled, with the reason; the remembered choice is kept).
 * Under "Piano solo" (or `preset` "piano": the Record tab) it is "Remove singing and drums": only the
 * piano part is transcribed, with any model (`pianoModel`: the piano solo model that runs after it, if any).
 */
export function SeparationOption({
  className,
  unusedReason,
  preset: presetOverride,
  pianoModel = false,
  seconds,
}: {
  className?: string;
  unusedReason?: string;
  preset?: PresetId;
  pianoModel?: PianoModelId | false;
  /** the recording's length, when known ("Analyze again") */
  seconds?: number;
}) {
  const { avail, checked: chosen, setChecked, preset, splitterOffered, splitter, setSplitter, fast } = useSeparationChoice(presetOverride, seconds);
  const piano = preset === 'piano';
  const modelEst = useMemo(() => (pianoModel ? pianoSpecialistSupport(undefined, undefined, undefined, pianoModel).estSecondsPerMinute : 0), [pianoModel]);
  const disabled = !avail.available || !!unusedReason;
  const checked = chosen && !unusedReason;
  const lowMemory = avail.engine === 'browser' && !avail.browser.recommended;
  const text = separationOptionText({ piano, engine: avail.engine, est: avail.browser.estSecondsPerMinute, maxSeconds: avail.browser.maxSeconds, modelEst, lowMemory, reason: avail.reason, fast });
  // SCNet's time here, for the "Best quality" hint
  const scnetEst = useMemo(() => separationSupport().estSecondsPerMinute, []);
  const showSplitter = splitterOffered && !disabled;
  return (
    <div className={cn('rounded-xl border border-ink-700 bg-ink-900/60 p-3.5', className)}>
      <label className={cn('flex items-start gap-2.5', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--color-accent-500)]"
          aria-describedby="sep-explain"
        />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink-50">
            {text.label}
            {avail.engine === 'server' && (
              <Badge tone="ok">
                <Server size={11} /> on your server
              </Badge>
            )}
            {avail.engine === 'browser' && (
              <Badge>
                <Cpu size={11} /> in this browser
              </Badge>
            )}
          </span>
          <span id="sep-explain" className="text-[12px] leading-relaxed text-ink-300">
            {text.explain}
          </span>
          {text.limits && <span className="text-[11.5px] leading-relaxed text-ink-400">{text.limits}</span>}
          {unusedReason ? (
            <span className="text-[11.5px] text-ink-400">{unusedReason}</span>
          ) : (
            disabled && avail.reason && <span className="text-[11.5px] text-ink-400">Not available: {avail.reason}</span>
          )}
          {text.warning && !unusedReason && (
            <span className="flex gap-1.5 text-[11.5px] leading-relaxed text-warn">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>{text.warning}</span>
            </span>
          )}
        </span>
      </label>
      {showSplitter && (
        // outside the label: a click here must not tick the box
        <div className={cn('mt-3 flex flex-col gap-1.5 border-t border-ink-700/70 pt-3 pl-6.5', !checked && 'opacity-60')} data-testid="splitter-option">
          <span className="flex flex-wrap items-center gap-2.5">
            <span className="text-[12.5px] font-medium text-ink-100">Splitter</span>
            <Segmented<Splitter>
              ariaLabel="Splitter"
              size="sm"
              value={splitter}
              onChange={setSplitter}
              options={[
                { value: 'fast', label: 'Fast', title: splitterHint('fast', scnetEst, piano) },
                { value: 'best', label: 'Best quality', title: splitterHint('best', scnetEst, piano) },
              ]}
            />
          </span>
          <span className="text-[11.5px] leading-relaxed text-ink-400">{splitterHint(splitter, scnetEst, piano)}</span>
        </div>
      )}
    </div>
  );
}
