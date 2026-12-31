/**
 * The Studio panel's Sound and Song tabs while the Guitar view shows (the piano roll's Look, Labels,
 * Sound and Notes tabs are about the piano and come back with the Piano roll): the guitar's sound and
 * volume, whether the recording plays, and the song's tempo, key and how its notes were found.
 */
import { say } from '../../../i18n';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Badge, Button, Section, Segmented, Select, Slider, Toggle } from '../../ui';
import { useStudio } from '../../../state/studioStore';
import { useGuitarUi, type GuitarSource } from '../../../state/guitarUi';
import { activePart, partSound } from '../../../lib/guitar/sanitize';
import { GUITAR_SOUND_OPTIONS, type GuitarSound } from '../../../lib/guitar/soundNames';
import { resolveMeter } from '../../../lib/sheet/grid';
import { regularBeats } from '../../../lib/music/beats';
import { generateAllArrangements } from '../../../lib/music/difficulty';
import { arrangementOptions } from '../../../lib/songs';
import { followsWrittenTempo } from '../../../lib/sheet/retime';
import { toast } from '../../../state/toastStore';
import { editActivePart } from './guitarEdit';
import { SongTempoSection } from '../panels/TempoControl';

export function GuitarSoundPanel() {
  const song = useStudio((s) => s.song);
  const ui = useGuitarUi();
  const part = activePart(song?.guitar);
  if (!song || !part) return null;
  const hasTrack = ui.trackOf === song.id;
  const source = ui.source === 'track' && !hasTrack ? 'original' : ui.source;
  return (
    <div>
      {song.hasAudio && (
        <Section title="What plays">
          <Segmented<GuitarSource>
            ariaLabel="What plays"
            value={source}
            onChange={(source) => ui.set({ source })}
            options={[
              { value: 'original', label: 'Original' },
              ...(hasTrack ? [{ value: 'track' as const, label: 'Just guitar' }] : []),
              { value: 'guitar', label: 'Tab notes' },
              { value: 'both', label: 'Both' },
            ]}
          />
          <p className="text-[11.5px] text-ink-400">
            {source === 'original'
              ? 'Your recording. It keeps its pitch when you slow it down.'
              : source === 'track'
                ? 'The real guitar from your recording, with the drums, bass and singing taken out. Other instruments can still be in it.'
                : source === 'guitar'
                  ? 'Only the notes of the tab, with the sound below.'
                  : 'The tab’s notes over your recording: a good way to hear wrong notes.'}
          </p>
        </Section>
      )}
      <Section title="Guitar">
        <Select<GuitarSound>
          label="Guitar sound"
          value={partSound(part)}
          options={GUITAR_SOUND_OPTIONS.map((o) => ({ value: o.value, label: o.name }))}
          onChange={(sound) => editActivePart((p) => ({ ...p, sound }))}
        />
        <p className="text-[11.5px] text-ink-400" data-testid="guitar-sound-hint">
          {(GUITAR_SOUND_OPTIONS.find((o) => o.value === partSound(part)) ?? GUITAR_SOUND_OPTIONS[1]).hint}
          {' Real recorded guitar notes.'}
        </p>
        {song.hasAudio && part.source.kind === 'transcribed' && (hasTrack || part.source.input === 'guitar') && (
          <Toggle label="Sound like the recording" hint="Matches the tone to the guitar in your song" checked={ui.matchTone} onChange={(matchTone) => ui.set({ matchTone })} />
        )}
        <Slider label="Volume" value={ui.volume} min={0} max={1} step={0.05} onChange={(volume) => ui.set({ volume })} format={(v) => `${Math.round(v * 100)}%`} />
      </Section>
    </div>
  );
}

export function GuitarSongPanel() {
  const song = useStudio((s) => s.song)!;
  const replaceSong = useStudio((s) => s.replaceSong);
  const part = activePart(song.guitar);
  const [bpm, setBpm] = useState(String(song.tempo.bpm));
  const tempoBpm = song.tempo.bpm;
  useEffect(() => setBpm(String(tempoBpm)), [tempoBpm]);
  const t = song.transcription;
  const heard = part?.source.kind === 'transcribed';
  const fromVideo = part?.source.kind === 'transcribed' && part.source.tab === 'video';
  // sheet music, MIDI files, the demo: setting the tempo re-times the whole song
  const written = followsWrittenTempo(song);

  const applyBpm = () => {
    const v = parseFloat(bpm);
    if (!Number.isFinite(v) || v < 20 || v > 300) {
      toast.error('Invalid tempo', 'Enter a BPM between 20 and 300.');
      return;
    }
    const first = song.tempo.beats[song.tempo.downbeatIndex] ?? song.base[0]?.start ?? 0;
    const tempo = { ...song.tempo, bpm: v, beats: regularBeats(v, first, song.duration), downbeatIndex: 0, source: 'manual' as const, confidence: 1 };
    const { sheet: _sheet, ...rest } = song;
    void _sheet;
    replaceSong({ ...rest, tempo, arrangements: generateAllArrangements(song.base, song.basePedal, tempo, song.duration, arrangementOptions(song)) });
    toast.success('Tempo updated', 'The bar lines and the metronome follow the new tempo.');
  };

  return (
    <div>
      <Section title="How the notes were found">
        {heard ? (
          <div className="flex gap-2 rounded-lg border border-warn/25 bg-warn/10 p-3 text-[12.5px] leading-relaxed text-ink-100">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />
            <div>
              <p className="font-medium text-warn">{fromVideo ? 'Read from the tab in the video' : 'Estimated from audio'}</p>
              <p className="mt-0.5 text-ink-200">
                {fromVideo
                  ? 'The strings and frets were read from the picture, the times and the tuning were found by listening. A number can be misread. Switch between Original and Guitar to compare, then tap a note to fix it.'
                  : 'Our guitar model found these notes in your recording and may make mistakes. Switch between Original and Guitar to compare, then tap a note to fix its string or delete it.'}{' '}
                <Link to="/accuracy" className="text-accent-400 hover:text-accent-300">
                  How accurate is it?
                </Link>
              </p>
            </div>
          </div>
        ) : (
          <div className="flex gap-2 rounded-lg border border-ok/25 bg-ok/10 p-3 text-[12.5px] text-ink-100">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" />
            <p>
              {part?.source.kind === 'tab-file'
                ? 'Exact notes from your tab file, with its own strings and frets, and repeats played in order.'
                : 'This tab was made from the song’s notes; the strings and frets were picked for you.'}
            </p>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-y-1 text-[12.5px]">
          <dt className="text-ink-300">Tempo</dt>
          <dd className="text-right text-ink-100" data-testid="tempo-value">
            {song.tempo.bpm} BPM {song.tempo.source === 'estimated' && song.tempo.confidence < 0.2 && <Badge tone="warn">uncertain</Badge>}
          </dd>
          <dt className="text-ink-300">Meter</dt>
          <dd className="text-right text-ink-100">
            {song.tempo.beatsPerBar}/{resolveMeter(song.tempo).beatUnit}
          </dd>
          {song.key && (
            <>
              <dt className="text-ink-300">Key</dt>
              <dd className="text-right text-ink-100">{say(song.key.name)}</dd>
            </>
          )}
          {part && (
            <>
              <dt className="text-ink-300">Notes in the tab</dt>
              <dd className="text-right text-ink-100">{part.notes.length}</dd>
            </>
          )}
          {heard && t.processingMs !== undefined && (
            <>
              <dt className="text-ink-300">Processing time</dt>
              <dd className="text-right text-ink-100">{(t.processingMs / 1000).toFixed(1)} s</dd>
            </>
          )}
          {heard && t.separation && (
            <>
              <dt className="text-ink-300">Singing and drums removed</dt>
              <dd className="text-right text-ink-100">{t.separation.engine === 'scnet-server' ? 'on the server' : 'in the browser'}</dd>
            </>
          )}
        </dl>
      </Section>
      {written ? (
        <SongTempoSection />
      ) : (
        <Section title="Tempo">
          <div className="flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-1 text-[12.5px] text-ink-200">
              BPM
              <input
                value={bpm}
                onChange={(e) => setBpm(e.target.value)}
                inputMode="decimal"
                className="focus-ring h-9 rounded-[10px] border border-ink-600 bg-ink-800 px-2.5 font-mono text-[13px] text-ink-50"
              />
            </label>
            <Button size="sm" onClick={applyBpm}>
              Set tempo
            </Button>
          </div>
          <p className="text-[11.5px] text-ink-400">Sets a steady beat for the bar lines and the metronome. The tab’s notes stay where they are.</p>
        </Section>
      )}
    </div>
  );
}
