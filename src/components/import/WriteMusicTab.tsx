/**
 * "Write music": start a new piece from blank sheet music. The song is made here (lib/sheet/blank.ts),
 * saved like any import, and opened in the Studio's sheet music in Write mode.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileMusic, PenLine } from 'lucide-react';
import { Button, cn } from '../ui';
import { BLANK_BARS, TEMPO_MAX, TEMPO_MIN, blankTempoUnit, newWrittenSong, tempoWord } from '../../lib/sheet/blank';
import { UNIT_LABEL } from '../../lib/sheet/tempoUnits';
import { saveSong } from '../../lib/storage/db';
import { useLibrary } from '../../state/libraryStore';
import { useSheetUi } from '../../state/sheetUi';
import { toast } from '../../state/toastStore';

const METERS: [number, 2 | 4 | 8][] = [
  [2, 4],
  [3, 4],
  [4, 4],
  [6, 8],
  [2, 2],
];

const MAJOR = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MINOR = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];
/** Every key signature as a major and a minor key ("0:major" = C major). */
const WRITE_KEYS: { value: string; label: string }[] = [
  ...MAJOR.map((n, i) => ({ value: `${i - 7}:major`, label: `${n} major` })),
  ...MINOR.map((n, i) => ({ value: `${i - 7}:minor`, label: `${n} minor` })),
];
const BAR_CHOICES = [8, 16, 32, 64];

const field = 'focus-ring h-11 w-full rounded-xl border border-ink-600 bg-ink-900 px-3.5 text-[14px] text-ink-50 placeholder:text-ink-400';
const label = 'text-[12.5px] font-medium text-ink-200';

function Chip({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'focus-ring h-10 min-w-12 rounded-lg border px-3 text-[13.5px] font-medium transition-colors',
        on ? 'border-accent-500 bg-accent-500/10 text-ink-50' : 'border-ink-600 text-ink-200 hover:border-ink-500 hover:text-ink-50',
      )}
    >
      {children}
    </button>
  );
}

/** A small drawing of the empty first bar: staves, clefs, time signature and the tempo. */
function Preview({ beats, unit, tempo, keyName }: { beats: number; unit: 2 | 4 | 8; tempo: number; keyName: string }) {
  const lines = (y: number) => [0, 1, 2, 3, 4].map((i) => <line key={`${y}-${i}`} x1={16} x2={244} y1={y + i * 8} y2={y + i * 8} stroke="currentColor" strokeWidth={1} />);
  const staves = [34, 90];
  const sig = (y: number) => (
    <g fontFamily="serif" fontWeight={700} fontSize={17} textAnchor="middle">
      <text x={62} y={y + 15}>
        {beats}
      </text>
      <text x={62} y={y + 31}>
        {unit}
      </text>
    </g>
  );
  return (
    <svg viewBox="0 0 260 136" className="w-full text-ink-100" role="img" aria-label={`Preview: ${beats}/${unit}, ${keyName}`}>
      <text x={18} y={20} fontSize={12} fill="currentColor">
        {UNIT_LABEL[blankTempoUnit(beats, unit)]} = {tempo}
      </text>
      {staves.map((y) => (
        <g key={y}>{lines(y)}</g>
      ))}
      <text x={22} y={staves[0] + 30} fontSize={34} fontFamily="serif" fill="currentColor">
        𝄞
      </text>
      <text x={22} y={staves[1] + 22} fontSize={26} fontFamily="serif" fill="currentColor">
        𝄢
      </text>
      {staves.map((y) => (
        <g key={`s${y}`} fill="currentColor">
          {sig(y)}
        </g>
      ))}
      <line x1={16} x2={16} y1={staves[0]} y2={staves[staves.length - 1] + 32} stroke="currentColor" />
      {[150, 244].map((x) => (
        <line key={x} x1={x} x2={x} y1={staves[0]} y2={staves[staves.length - 1] + 32} stroke="currentColor" />
      ))}
    </svg>
  );
}

export function WriteMusicTab() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('Untitled');
  const [composer, setComposer] = useState('');
  const [meter, setMeter] = useState<[number, 2 | 4 | 8]>([4, 4]);
  const [other, setOther] = useState(false);
  const [key, setKey] = useState('0:major');
  const [tempo, setTempo] = useState('100');
  const [bars, setBars] = useState(BLANK_BARS);
  const [pickup, setPickup] = useState(0);
  const [busy, setBusy] = useState(false);
  const [beats, unit] = meter;
  const bpm = Number(tempo);
  const tempoOk = Number.isFinite(bpm) && bpm >= TEMPO_MIN && bpm <= TEMPO_MAX;
  const keyLabel = useMemo(() => WRITE_KEYS.find((k) => k.value === key)?.label ?? 'C major', [key]);
  const pickups = [0, 1, 2, 3].filter((p) => p < beats);
  const setBeats = (b: number, u: 2 | 4 | 8) => {
    setMeter([b, u]);
    if (pickup >= b) setPickup(0);
  };

  const start = async () => {
    if (!tempoOk || busy) return;
    setBusy(true);
    try {
      const [fifths, mode] = key.split(':');
      const song = newWrittenSong({
        title,
        composer,
        beatsPerBar: beats,
        beatUnit: unit,
        fifths: Number(fifths),
        mode: mode === 'minor' ? 'minor' : 'major',
        tempo: Math.round(bpm),
        bars,
        pickup,
      });
      await saveSong(song);
      void useLibrary.getState().refresh();
      // the Studio opens it on Hard, on the sheet, in Write mode (Studio.tsx)
      useSheetUi.getState().set({ openWrite: song.id });
      navigate(`/studio/${song.id}`);
    } catch (e) {
      toast.error('Couldn’t start the piece', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_17rem]" data-testid="write-music">
      <div className="flex min-w-0 flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="write-title" className={label}>
              Title
            </label>
            <input id="write-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.currentTarget.select()} className={field} data-testid="write-title" />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="write-composer" className={label}>
              Composer <span className="font-normal text-ink-400">(optional)</span>
            </label>
            <input id="write-composer" value={composer} maxLength={120} placeholder="Your name" onChange={(e) => setComposer(e.target.value)} className={field} data-testid="write-composer" />
          </div>
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend className={cn(label, 'mb-1.5')}>Time signature</legend>
          <div className="flex flex-wrap gap-2">
            {METERS.map(([b, u]) => (
              <Chip key={`${b}/${u}`} on={!other && b === beats && u === unit} onClick={() => (setOther(false), setBeats(b, u))} testId={`write-meter-${b}-${u}`}>
                {b}/{u}
              </Chip>
            ))}
            <Chip on={other} onClick={() => setOther(true)} testId="write-meter-other">
              Other…
            </Chip>
          </div>
          {other && (
            <div className="mt-1 flex items-center gap-2 text-[13px] text-ink-200">
              <input
                type="number"
                min={1}
                max={16}
                value={beats}
                aria-label="Beats in a bar"
                onChange={(e) => setBeats(Math.max(1, Math.min(16, Math.round(Number(e.target.value) || 1))), unit)}
                className="focus-ring h-10 w-16 rounded-lg border border-ink-600 bg-ink-900 px-2 text-center text-ink-50"
                data-testid="write-beats"
              />
              <span>/</span>
              <select
                value={unit}
                aria-label="Beat note"
                onChange={(e) => setBeats(beats, Number(e.target.value) as 2 | 4 | 8)}
                className="focus-ring h-10 rounded-lg border border-ink-600 bg-ink-900 px-2 text-ink-50"
                data-testid="write-unit"
              >
                {[2, 4, 8].map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          )}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="write-key" className={label}>
              Key
            </label>
            <select id="write-key" value={key} onChange={(e) => setKey(e.target.value)} className={field} data-testid="write-key">
              <optgroup label="Major">
                {WRITE_KEYS.filter((k) => k.value.endsWith('major')).map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Minor">
                {WRITE_KEYS.filter((k) => k.value.endsWith('minor')).map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </optgroup>
            </select>
            <p className="text-[11.5px] text-ink-400">You can change it at any bar later.</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="write-tempo" className={label}>
              Tempo
            </label>
            <div className={cn('flex h-11 items-center gap-2 rounded-xl border bg-ink-900 px-3', tempoOk ? 'border-ink-600' : 'border-warn')}>
              <span className="shrink-0 text-[15px] whitespace-nowrap text-ink-200" title="Beats of this note per minute">
                {UNIT_LABEL[blankTempoUnit(beats, unit)]} =
              </span>
              <input
                id="write-tempo"
                value={tempo}
                inputMode="numeric"
                onChange={(e) => setTempo(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
                aria-invalid={!tempoOk}
                className="focus-ring w-full min-w-0 rounded bg-transparent text-[14px] text-ink-50"
                data-testid="write-tempo"
              />
            </div>
            <p className={cn('text-[11.5px]', tempoOk ? 'text-ink-400' : 'text-warn')}>{tempoOk ? `${tempoWord(bpm)} · beats per minute` : `Enter ${TEMPO_MIN} to ${TEMPO_MAX}.`}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="write-bars" className={label}>
              Bars to start with
            </label>
            <select id="write-bars" value={bars} onChange={(e) => setBars(Number(e.target.value))} className={field} data-testid="write-bars">
              {BAR_CHOICES.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <p className="text-[11.5px] text-ink-400">More are added as you write.</p>
          </div>
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend className={cn(label, 'mb-1.5')}>Pickup bar</legend>
          <div className="flex flex-wrap gap-2">
            {pickups.map((p) => (
              <Chip key={p} on={pickup === p} onClick={() => setPickup(p)} testId={`write-pickup-${p}`}>
                {p === 0 ? 'None' : p === 1 ? '1 beat' : `${p} beats`}
              </Chip>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="lg" icon={<PenLine size={17} />} disabled={!tempoOk || busy} onClick={() => void start()} data-testid="write-start">
            Start writing
          </Button>
          <Link to="/import?tab=midi" className="focus-ring inline-flex h-11 items-center gap-1.5 rounded-xl border border-ink-600 px-4 text-[13.5px] font-medium text-ink-100 hover:border-ink-500 hover:text-ink-50">
            <FileMusic size={15} /> Start from a MIDI or MusicXML file instead
          </Link>
        </div>
      </div>

      <aside className="flex flex-col gap-3">
        <div className="rounded-xl border border-ink-700 bg-ink-900/60 p-3">
          <p className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-ink-400 uppercase">Preview</p>
          <div className="rounded-lg bg-ink-850 p-2">
            <Preview beats={beats} unit={unit} tempo={tempoOk ? Math.round(bpm) : 100} keyName={keyLabel} />
          </div>
          <p className="mt-2 text-[12px] text-ink-300">
            {keyLabel} · {beats}/{unit} · {bars} bars{pickup ? ` + a ${pickup}-beat pickup` : ''}
          </p>
        </div>
        <p className="text-[12.5px] leading-relaxed text-ink-300">
          Opens in the Piano Studio. Every note you write shows up in the piano roll, plays back, and can be exported as a video, MIDI, MusicXML or PDF. Easy and Medium
          are made from what you write.
        </p>
      </aside>
    </div>
  );
}
