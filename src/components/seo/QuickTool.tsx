/**
 * The converter on the pages written for search (pages/Landing.tsx): pick a file, wait, download, without
 * leaving the page. quickConvert.ts runs the import, QuickResult.tsx (loaded when it is needed) makes the files.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ACCEPT, Dropzone } from '../import/Dropzone';
import { JobProgress } from '../import/JobProgress';
import { Segmented } from '../ui';
import { pianoModelChoice, useImport } from '../../state/importStore';
import { useSettings } from '../../state/settingsStore';
import { pianoSpecialistSupport } from '../../lib/pianoSpecialist';
import { TUNING_PRESETS } from '../../lib/guitar/tuning';
import type { QuickToolKind } from '../../seo/types';
import { convertFiles, importRunning, type QuickChoices } from './quickConvert';

const loadResult = () => import('./QuickResult');
const QuickResult = lazy(() => loadResult().then((m) => ({ default: m.QuickResult })));

const DROP: Record<QuickToolKind, { title: string; formats: string; accept: string; multiple?: boolean }> = {
  midi: { title: 'Drop a song here, or tap to pick a file', formats: 'MP3, WAV, M4A, FLAC, OGG or a video', accept: ACCEPT },
  sheet: { title: 'Drop a song here, or tap to pick a file', formats: 'MP3, WAV, M4A, FLAC, OGG or a video', accept: ACCEPT },
  roll: { title: 'Drop a song here, or tap to pick a file', formats: 'MP3, WAV, M4A, FLAC, a video or MIDI', accept: ACCEPT },
  video: { title: 'Drop a song or a MIDI file here, or tap to pick one', formats: 'MP3, WAV, M4A, a video or MIDI', accept: ACCEPT },
  tab: { title: 'Drop a guitar recording here, or tap to pick a file', formats: 'MP3, WAV, M4A, FLAC, OGG or a video', accept: ACCEPT },
  // (no filter: phones grey out .mid, .mxl and .mscz files when one is set)
  'score-midi': { title: 'Drop sheet music here, or tap to pick it', formats: 'PDF, photos, MusicXML or MuseScore', accept: '', multiple: true },
  'midi-video': { title: 'Drop a MIDI file here, or tap to pick it', formats: '.mid or .midi', accept: '' },
};

export function QuickTool({ kind }: { kind: QuickToolKind }) {
  const navigate = useNavigate();
  const job = useImport((s) => s.job);
  const failed = useImport((s) => s.failed);
  const cancel = useImport((s) => s.cancel);
  const clear = useImport((s) => s.clear);
  const highOffered = pianoSpecialistSupport(undefined, undefined, undefined, 'high').available;
  const [choices, setChoices] = useState<QuickChoices>(() => ({
    music: useSettings.getState().detectionPreset === 'mix' ? 'song' : 'piano',
    model: highOffered && pianoModelChoice(useImport.getState().prefs) === 'high' ? 'high' : 'normal',
    guitar: 'guitar',
    tuning: 'standard',
  }));
  /** the store's job this page started (a retry keeps the page's place: any job after it is still ours) */
  const [mine, setMine] = useState<number | null>(null);
  const [opening, setOpening] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const set = (patch: Partial<QuickChoices>) => setChoices((c) => ({ ...c, ...patch }));

  const onFiles = async (files: File[]) => {
    setError('');
    setNote('');
    if (opening) return;
    if (importRunning()) return setError('Another song is still being worked on. Wait for it to finish, then try again.');
    clear();
    void loadResult().catch(() => {}); // ready by the time the notes are
    const before = useImport.getState().job?.id;
    setOpening(true);
    // the job appears once the file is open: from then on this page shows it
    const stop = useImport.subscribe((s) => {
      if (s.job && s.job.id !== before) {
        stop();
        if (alive.current) {
          setMine(s.job.id);
          setOpening(false);
        }
      }
    });
    try {
      await convertFiles(files, kind, choices, setNote);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : 'This file could not be opened.');
    } finally {
      stop();
      if (alive.current) setOpening(false);
    }
  };
  const again = () => {
    clear();
    setMine(null);
    setNote('');
  };

  const shown = job && mine !== null && job.id >= mine ? job : null;
  const song = kind === 'midi' || kind === 'sheet' || kind === 'roll' || kind === 'video';
  return (
    <section aria-label="Converter" id="tool" className="scroll-mt-4 flex flex-col gap-4 rounded-2xl border border-ink-700 bg-ink-900/40 p-4 sm:p-5" data-testid="quick-tool">
      {!shown && (
        <>
          {song && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="text-[13.5px] font-medium text-ink-100">What is it?</span>
                <Segmented
                  ariaLabel="What is it?"
                  value={choices.music}
                  onChange={(music) => set({ music })}
                  options={[
                    { value: 'piano', label: 'Piano only' },
                    { value: 'song', label: 'Song with singing or a band' },
                  ]}
                />
              </div>
              {choices.music === 'piano' && highOffered && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <span className="text-[13.5px] font-medium text-ink-100">Accuracy</span>
                  <Segmented
                    ariaLabel="Accuracy"
                    value={choices.model}
                    onChange={(model) => set({ model })}
                    options={[
                      { value: 'normal', label: 'Normal' },
                      { value: 'high', label: 'High (slower)' },
                    ]}
                  />
                </div>
              )}
            </div>
          )}
          {kind === 'tab' && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <Segmented
                ariaLabel="What is it?"
                value={choices.guitar}
                onChange={(guitar) => set({ guitar })}
                options={[
                  { value: 'guitar', label: 'Guitar only' },
                  { value: 'mix', label: 'Full song' },
                ]}
              />
              <label className="flex items-center gap-2 text-[13.5px] font-medium text-ink-100">
                Tuning
                <select value={choices.tuning} onChange={(e) => set({ tuning: e.target.value })} className="focus-ring h-9 rounded-lg border border-ink-600 bg-ink-850 px-2 text-[16px] font-normal text-ink-50 sm:text-[13.5px]">
                  {TUNING_PRESETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <Dropzone compact accept={DROP[kind].accept} multiple={DROP[kind].multiple} onFiles={(f) => void onFiles(f)}>
            <p className="text-[15px] font-medium text-ink-50">{opening ? 'Opening the file…' : DROP[kind].title}</p>
            <p className="text-[12.5px] text-ink-300">{DROP[kind].formats}</p>
          </Dropzone>
          <p className="text-[12.5px] leading-relaxed text-ink-300">
            It runs on your device, so your file isn’t uploaded. Want every option, or to record with the microphone?{' '}
            <Link to={kind === 'score-midi' || kind === 'midi-video' ? '/import?tab=midi' : '/import'} className="text-accent-400 hover:text-accent-300">
              Use the full Import page
            </Link>
            .
          </p>
        </>
      )}
      {error && (
        <p className="text-[13.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="text-[13px] text-ink-200" role="status">
          {note}
        </p>
      )}
      {shown && shown.stage !== 'done' && <JobProgress job={shown} failed={failed} onCancel={() => (cancel(), again())} onDismiss={again} pianoModelSelected={choices.model === 'high'} className="border-0 bg-transparent p-0 shadow-none" />}
      {shown?.stage === 'done' && shown.songId && (
        <Suspense fallback={<p className="text-[14px] text-ink-200">Almost ready…</p>}>
          <QuickResult key={shown.songId} songId={shown.songId} kind={kind} warnings={shown.warnings} onAgain={again} onOpen={() => navigate(`/studio/${shown.songId}`)} />
        </Suspense>
      )}
    </section>
  );
}
