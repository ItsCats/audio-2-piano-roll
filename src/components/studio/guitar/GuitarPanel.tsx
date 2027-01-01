/**
 * The Studio panel's Guitar tab (songs with a guitar part): view options and what can be done with the
 * part (fingering, keeping the exports in step with it, removing it). The guitar's sound is in the Sound
 * tab (GuitarSidePanels.tsx) while the Guitar view shows.
 */
import { say } from '../../../i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { Button, Section, Segmented, Select, Slider, Toggle } from '../../ui';
import { useStudio } from '../../../state/studioStore';
import { useGuitarUi, type GuitarLook } from '../../../state/guitarUi';
import { activePart, usablePart, withoutPart } from '../../../lib/guitar/sanitize';
import { tuningName } from '../../../lib/guitar/importTab';
import { backToHeard, refinger } from '../../../lib/guitar/convert';
import { editedLevels, partRefreshedFromPiano, pianoFromPart } from '../../../lib/guitar/partOps';
import type { FingeringStyle } from '../../../lib/guitar/fingering';
import type { GuitarPart } from '../../../lib/guitar/types';
import { levelName, joinAnd } from '../../../lib/songs';
import { tuningPreset, UNSURE_CONF } from '../../../lib/guitar/tuning';
import { editActivePart } from './guitarEdit';
import { toast } from '../../../state/toastStore';

const STYLE_OPTIONS: { value: FingeringStyle; label: string }[] = [
  { value: 'follow', label: 'Natural' },
  { value: 'position', label: 'Stay in one spot' },
  { value: 'beginner', label: 'Beginner (near the nut)' },
];

const FORMAT_NAMES: Record<string, string> = { musicxml: 'MusicXML', mxl: 'MusicXML', gp: 'Guitar Pro', gpx: 'Guitar Pro', gp5: 'Guitar Pro', gp4: 'Guitar Pro', gp3: 'Guitar Pro' };

export function partSourceText(part: GuitarPart): string {
  const s = part.source;
  if (s.kind === 'from-piano') return `Made from the piano notes (${say(s.level)}).`;
  if (s.kind === 'tab-file') return `The tab from your ${FORMAT_NAMES[s.format] ?? 'tab'} file, with its own strings and frets.`;
  if (s.tab === 'video') return 'Strings and frets read from the tab in your video; the times come from the sound.';
  return s.input === 'mix-other'
    ? `Heard by the ${s.model === 'high' ? 'high-accuracy' : 'normal'} guitar model in the song, after removing singing, drums and bass.`
    : `Heard by the ${s.model === 'high' ? 'high-accuracy' : 'normal'} guitar model in a guitar-only recording.`;
}

/** "Standard tuning (E A D G B E), no capo." / "Drop D tuning (D A D G B E), capo on fret 2." */
function tuningText(part: GuitarPart): string {
  const preset = tuningPreset(part.tuning);
  const t = part.tuning.join();
  const kind = preset
    ? preset.id === 'standard'
      ? 'Standard tuning'
      : `${preset.name.replace(/ \(.*\)$/, '')}${preset.id === 'half-down' || preset.id === 'whole-down' ? '' : ' tuning'}`
    : t === '43,38,33,28'
      ? 'Standard bass tuning'
      : `${part.tuning.length}-string tuning`;
  const name = `${kind} (${tuningName(part.tuning)})`;
  return `${name}, ${part.capo ? `capo on fret ${part.capo}` : 'no capo'}.`;
}

const undoAction = { label: 'Undo', onClick: () => useStudio.getState().undo() };

export function GuitarPanel() {
  const song = useStudio((s) => s.song);
  const difficulty = useStudio((s) => s.difficulty);
  const ui = useGuitarUi();
  const part = activePart(song?.guitar);
  const [style, setStyle] = useState<FingeringStyle>('follow');
  if (!song || !part) return null;
  const transcribed = part.source.kind === 'transcribed';
  const fromFile = part.source.kind === 'tab-file';
  // the exports come from the song's own notes (a recording or a tab file), not from piano notes
  const ownNotes = transcribed || fromFile;
  const parts = (song.guitar?.parts ?? []).filter(usablePart);
  const fixed = part.notes.filter((n) => n.fixed).length;
  const moved = part.notes.filter((n) => n.heard).length;
  const unsure = part.notes.filter((n) => n.conf !== undefined && n.conf < UNSURE_CONF).length;

  const redo = () => {
    editActivePart((p) => ({ ...refinger(p, style), edited: true }));
    toast.success('Strings and frets picked again', fixed ? `Your ${fixed} fixed note${fixed === 1 ? '' : 's'} stayed where you put them.` : undefined, { ttl: 8000, actions: [undoAction] });
  };
  const heard = () => {
    editActivePart((p) => backToHeard(p));
    toast.success('Back to what the model heard', `${moved} note${moved === 1 ? '' : 's'} moved back. Deleted notes stay deleted.`, { ttl: 8000, actions: [undoAction] });
  };
  const rebuildPiano = () => {
    const edited = editedLevels(song);
    if (edited.length && !window.confirm(`Update the exports from the tab? Your changes to the ${joinAnd(edited.map(levelName))} note list${edited.length === 1 ? '' : 's'} will be replaced.`)) return;
    useStudio.getState().editSong((s) => pianoFromPart(s, part));
    toast.success('Exports updated from the tab', 'Videos, MIDI, sheet music and audio now follow your tab.', { ttl: 8000, actions: [undoAction] });
  };
  const refresh = () => {
    if ((part.edited || fixed) && !window.confirm('Make the tab again from the piano notes? Your guitar fixes will be replaced.')) return;
    useStudio.getState().editSong((s) => partRefreshedFromPiano(s, part, difficulty));
    toast.success('Tab made again', `From the ${levelName(difficulty)} piano notes.`, { ttl: 8000, actions: [undoAction] });
  };
  const remove = () => {
    if (!window.confirm('Remove the guitar part from this song? The piano notes stay.')) return;
    useStudio.getState().editSong((s) => ({ guitar: s.guitar ? withoutPart(s.guitar, part.id) : undefined }));
    ui.set({ view: false });
  };
  return (
    <div>
      <Section title="Your guitar">
        <p className="text-[12.5px] text-ink-200" data-testid="guitar-tuning">
          {tuningText(part)}
        </p>
        {transcribed && (
          <p className="text-[11.5px] text-ink-400">
            {part.source.kind === 'transcribed' && part.source.tab === 'video'
              ? 'Found by listening. Not right? Pick the tuning on the Import page and import the video again.'
              : 'Set on the Import page before the recording is transcribed.'}
          </p>
        )}
      </Section>
      <Section title="Show">
        <Segmented<GuitarLook>
          ariaLabel="Look"
          value={ui.look}
          onChange={(look) => ui.set({ look })}
          options={[
            { value: 'neck', label: 'Guitar neck' },
            { value: 'tab', label: 'Printed tab' },
          ]}
        />
        {ui.look === 'tab' && <Toggle label="Guitar beside the tab" hint="Shows where each note is on the neck, now and next" checked={ui.coach} onChange={(coach) => ui.set({ coach })} />}
        <Toggle label="Low E line on top" hint="Off: high e on top, like printed tab" checked={ui.lowOnTop} onChange={(lowOnTop) => ui.set({ lowOnTop })} />
        <Slider label="Note spacing" value={ui.zoom} min={0.6} max={1.8} step={0.1} onChange={(zoom) => ui.set({ zoom })} format={(v) => `${Math.round(v * 100)}%`} />
      </Section>
      <Section title="This part">
        {parts.length > 1 && (
          <Select<string>
            label="Part"
            value={part.id}
            options={parts.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(id) => useStudio.getState().editSong((s) => (s.guitar ? { guitar: { ...s.guitar, active: id } } : {}))}
          />
        )}
        <p className="text-[12.5px] text-ink-200" data-testid="guitar-part-source">
          {partSourceText(part)} {part.notes.length} notes.
        </p>
        {part.estimated && (
          <p className="text-[11.5px] text-ink-400" data-testid="guitar-unsure-text">
            It’s a best guess. Tap a note to fix its string or how it is played, or delete it.
            {unsure > 0 ? ` A dotted orange underline marks the ${unsure} note${unsure === 1 ? '' : 's'} the model was least sure of.` : ''}
          </p>
        )}
        {transcribed ? (
          <>
            <Button size="sm" variant="subtle" icon={<Undo2 size={14} />} onClick={heard} disabled={!moved} data-testid="guitar-back-to-heard">
              Back to what the model heard
            </Button>
            <p className="text-[11.5px] text-ink-400">{moved ? `Puts the ${moved} moved note${moved === 1 ? '' : 's'} back on their first string.` : 'Nothing moved yet.'}</p>
          </>
        ) : fromFile ? (
          <p className="text-[11.5px] text-ink-400">Tap a note to move it to another string, or delete it.</p>
        ) : (
          <>
            <Select<FingeringStyle> label="Where on the neck" value={style} options={STYLE_OPTIONS} onChange={setStyle} />
            <Button size="sm" variant="subtle" icon={<RotateCcw size={14} />} onClick={redo}>
              Redo strings and frets
            </Button>
            <p className="text-[11.5px] text-ink-400">Picks new strings for every note you didn’t fix yourself.</p>
          </>
        )}
      </Section>
      <Section title={ownNotes ? 'Exports' : 'Piano notes'}>
        <p className="text-[11.5px] text-ink-300">
          {ownNotes
            ? 'Video, MIDI, sheet music and audio exports are made from the song’s note list, not from this tab.'
            : 'Video, MIDI, sheet music and audio exports use the piano notes, not this tab.'}
        </p>
        {ownNotes ? (
          <>
            <Button size="sm" variant="subtle" icon={<RefreshCw size={14} />} onClick={rebuildPiano} data-testid="guitar-rebuild-piano">
              Update exports from the tab
            </Button>
            <p className="text-[11.5px] text-ink-400">After fixing notes here, so the exports match your tab.</p>
          </>
        ) : (
          <>
            <Button size="sm" variant="subtle" icon={<RefreshCw size={14} />} onClick={refresh} data-testid="guitar-refresh-from-piano">
              Refresh from piano notes
            </Button>
            <p className="text-[11.5px] text-ink-400">{`Makes the tab again from the ${levelName(difficulty)} piano notes, after you changed them.`}</p>
          </>
        )}
      </Section>
      <Section title="Remove">
        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={remove}>
          Remove guitar part
        </Button>
      </Section>
      <p className="px-4 pb-4 text-[11px] text-ink-400">
        Guitar models: CC BY-NC-SA 4.0.{' '}
        <Link to="/credits" className="text-accent-400 hover:text-accent-300">
          Credits
        </Link>
      </p>
    </div>
  );
}
