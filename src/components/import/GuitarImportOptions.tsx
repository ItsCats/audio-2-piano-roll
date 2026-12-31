/**
 * The Import page's "Piano / Guitar" choice and, for Guitar, the recording kind (guitar only or a full
 * song), the guitar's tuning and capo, its sound (how the tab plays back) and the model (normal or high accuracy), with the
 * download size and a time estimate. The
 * choices are remembered in the import prefs (importStore `guitar`). The guitar code itself loads only
 * when a guitar import starts.
 */
import { useMemo } from 'react';
import { Segmented, Select, Toggle } from '../ui';
import { GUITAR_PREF_DEFAULT, useImport, type GuitarInputChoice, type GuitarSlotChoice } from '../../state/importStore';
import { GUITAR_SOUND_OPTIONS, type GuitarSound } from '../../lib/guitar/soundNames';
import { guitarModelEstimate } from '../../lib/guitar/transcribe/slots';
import { separationSupport } from '../../lib/separation';
import { wasmThreads } from '../../lib/isolation';
import { isPhoneOrTablet, pageDeviceInfo } from '../../lib/transcription/backendChoice';
import { MAX_CAPO, TUNING_PRESETS } from '../../lib/guitar/tuning';

const CAPO_OPTIONS = Array.from({ length: MAX_CAPO + 1 }, (_, i) => ({ value: i, label: i ? `Fret ${i}` : 'No capo' }));

/** "about 40 seconds" / "about 1½ minutes" */
export function guitarTimeText(seconds: number): string {
  const s = Math.max(5, Math.round(seconds / 5) * 5);
  if (s < 90) return `about ${s} seconds`;
  const halves = Math.round(s / 30);
  return `about ${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} minutes`;
}

const estimate = (slot: GuitarSlotChoice, input: GuitarInputChoice) => guitarModelEstimate(slot, wasmThreads(4), isPhoneOrTablet(pageDeviceInfo() ?? { ua: '' }), input === 'mix');

export function useGuitarChoice() {
  const pref = useImport((s) => s.prefs.guitar) ?? GUITAR_PREF_DEFAULT;
  const set = useImport((s) => s.setGuitarPref);
  return { ...GUITAR_PREF_DEFAULT, ...pref, set };
}

/** "I want to learn: Piano | Guitar" */
export function InstrumentChoice() {
  const { on, set } = useGuitarChoice();
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[12.5px] font-medium text-ink-200">What do you want to learn?</span>
      <Segmented<'piano' | 'guitar'>
        ariaLabel="Instrument"
        value={on ? 'guitar' : 'piano'}
        onChange={(v) => set({ on: v === 'guitar' })}
        options={[
          { value: 'piano', label: 'Piano' },
          { value: 'guitar', label: 'Guitar' },
        ]}
      />
    </div>
  );
}

export function GuitarImportOptions() {
  const { input, model, sound, tuning, capo, readTab, set } = useGuitarChoice();
  const tuningId = TUNING_PRESETS.some((p) => p.id === tuning) ? tuning! : 'standard';
  const capoFret = capo && capo > 0 && capo <= MAX_CAPO ? capo : 0;
  const soundInfo = GUITAR_SOUND_OPTIONS.find((o) => o.value === sound) ?? GUITAR_SOUND_OPTIONS[1];
  const sep = useMemo(() => separationSupport(), []);
  const normal = estimate('normal', input);
  const high = estimate('high', input);
  const chosen = model === 'high' ? high : normal;
  return (
    <div className="flex flex-col gap-4" data-testid="guitar-options">
      <div className="flex flex-col gap-2">
        <span className="text-[12.5px] font-medium text-ink-200">What kind of recording is it?</span>
        <Segmented<GuitarInputChoice>
          ariaLabel="Recording kind"
          value={input}
          onChange={(v) => set({ input: v })}
          options={[
            { value: 'guitar', label: 'Guitar only' },
            { value: 'mix', label: 'Full song' },
          ]}
        />
        <p className="text-[12px] text-ink-300">
          {input === 'guitar'
            ? 'Just a guitar, plugged in or played into a mic. This gives the best tab.'
            : 'A song with singing, drums and bass. They are removed first, then the guitar is found. Less exact: keyboards and synths can show up as guitar notes.'}
        </p>
        {input === 'mix' && !sep.ok && <p className="text-[12px] text-warn">{sep.reason ?? 'This browser can’t remove the singing and drums, so the whole song will be used.'}</p>}
        {input === 'mix' && sep.ok && !sep.recommended && <p className="text-[12px] text-warn">Removing the singing and drums takes a lot of memory and may be slow on this device.</p>}
      </div>
      <div data-testid="guitar-read-tab">
        <Toggle
          label="Read the tab shown in a video"
          hint="If you pick a video that shows a tab, the strings and frets are read from the picture. The times come from the sound."
          checked={readTab !== false}
          onChange={(v) => set({ readTab: v })}
        />
      </div>
      <div className="flex flex-col gap-2" data-testid="guitar-tuning-choice">
        <span className="text-[12.5px] font-medium text-ink-200">How is the guitar tuned?</span>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <Select<string> label="Tuning" value={tuningId} onChange={(v) => set({ tuning: v })} options={TUNING_PRESETS.map((p) => ({ value: p.id, label: p.name }))} />
          <Select<number> label="Capo" value={capoFret} onChange={(v) => set({ capo: v })} options={CAPO_OPTIONS} />
        </div>
        <p className="text-[12px] text-ink-300">
          {tuningId === 'standard' && !capoFret
            ? 'Most songs use standard tuning. Not sure? Leave it: if the guitar sounds tuned down, you’ll get a tip after the import.'
            : 'The tab’s fret numbers will match your guitar' + (capoFret ? ', counted from the capo.' : '.')}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[12.5px] font-medium text-ink-200">What does the guitar sound like?</span>
        <Segmented<GuitarSound>
          ariaLabel="Guitar sound"
          size="sm"
          value={soundInfo.value}
          onChange={(v) => set({ sound: v })}
          options={GUITAR_SOUND_OPTIONS.map((o) => ({ value: o.value, label: o.label, title: o.name }))}
        />
        <p className="text-[12px] text-ink-300" data-testid="guitar-sound-hint">
          {soundInfo.hint} The tab plays back with this sound. You can change it later in the Studio’s Sound tab.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[12.5px] font-medium text-ink-200">Guitar model</span>
        <Segmented<GuitarSlotChoice>
          ariaLabel="Guitar model"
          value={model}
          onChange={(v) => set({ model: v })}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'high', label: 'High accuracy' },
          ]}
        />
        <p className="text-[12px] text-ink-300">
          {model === 'high' ? 'Finds the most notes. ' : 'Quicker, and a smaller download. '}
          {`Downloads ${chosen.downloadMB} MB once. Takes ${guitarTimeText(chosen.secondsPerMinute)} per minute of music here`}
          {input === 'mix' ? ', plus removing the singing and drums.' : '.'}
        </p>
      </div>
      <p className="text-[11.5px] text-ink-400">The tab is a best guess: tap any note in the Guitar view to fix its string.</p>
    </div>
  );
}
