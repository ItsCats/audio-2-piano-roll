/**
 * The Studio panel's Guitar tab (songs with a guitar part): view options, the guitar sound, and what can
 * be done with the part (fingering, keeping it in step with the piano notes, removing it).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Piano, RefreshCw, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { Button, Section, Select, Slider, Toggle } from '../../ui';
import { useStudio } from '../../../state/studioStore';
import { useGuitarUi } from '../../../state/guitarUi';
import { activePart, partSound, withoutPart } from '../../../lib/guitar/sanitize';
import { GUITAR_SOUND_OPTIONS, type GuitarSound } from '../../../lib/guitar/soundNames';
import { backToHeard, refinger } from '../../../lib/guitar/convert';
import { editedLevels, partRefreshedFromPiano, pianoFromPart } from '../../../lib/guitar/partOps';
import type { FingeringStyle } from '../../../lib/guitar/fingering';
import type { GuitarPart } from '../../../lib/guitar/types';
import { levelName, joinAnd } from '../../../lib/songs';
import { UNSURE_CONF } from '../../../lib/guitar/tuning';
import { editActivePart } from './guitarEdit';
import { toast } from '../../../state/toastStore';

const STYLE_OPTIONS: { value: FingeringStyle; label: string }[] = [
  { value: 'follow', label: 'Natural' },
  { value: 'position', label: 'Stay in one spot' },
  { value: 'beginner', label: 'Beginner (near the nut)' },
];

export function partSourceText(part: GuitarPart): string {
  const s = part.source;
  if (s.kind === 'from-piano') return `Made from the piano notes (${s.level}).`;
  const model = s.model === 'high' ? 'high-accuracy' : 'normal';
  return s.input === 'mix-other'
    ? `Heard by the ${model} guitar model in the song, after removing singing, drums and bass.`
    : `Heard by the ${model} guitar model in a guitar-only recording.`;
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
    if (edited.length && !window.confirm(`Rebuild the piano notes from the tab? Your changes to ${joinAnd(edited.map(levelName))} will be replaced.`)) return;
    useStudio.getState().editSong((s) => pianoFromPart(s, part));
    toast.success('Piano notes rebuilt from the tab', 'Every level now follows the guitar notes.', { ttl: 8000, actions: [undoAction] });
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
        <p className="text-[12.5px] text-ink-200">Standard tuning (E A D G B E), no capo.</p>
        <p className="text-[11.5px] text-ink-400">Other tunings and a capo come later.</p>
      </Section>
      <Section title="Show">
        <Toggle label="Hand coach" hint="Where to put your fingers, now and next" checked={ui.coach} onChange={(coach) => ui.set({ coach })} />
        <Toggle label="Low E string on top" hint="Off: high e on top, like tab" checked={ui.lowOnTop} onChange={(lowOnTop) => ui.set({ lowOnTop })} />
        <Slider label="Note spacing" value={ui.zoom} min={0.6} max={1.8} step={0.1} onChange={(zoom) => ui.set({ zoom })} format={(v) => `${Math.round(v * 100)}%`} />
      </Section>
      <Section title="Sound">
        <Select<GuitarSound>
          label="Guitar sound"
          value={partSound(part)}
          options={GUITAR_SOUND_OPTIONS.map((o) => ({ value: o.value, label: o.name }))}
          onChange={(sound) => editActivePart((p) => ({ ...p, sound }))}
        />
        <Slider label="Guitar volume" value={ui.volume} min={0} max={1} step={0.05} onChange={(volume) => ui.set({ volume })} format={(v) => `${Math.round(v * 100)}%`} />
        <p className="text-[11.5px] text-ink-400">A sound made by the site, to hear the tab. Turn up “Original recording” in Sound to hear the real song.</p>
      </Section>
      <Section title="This part">
        <p className="text-[12.5px] text-ink-200" data-testid="guitar-part-source">
          {partSourceText(part)} {part.notes.length} notes.
        </p>
        {part.estimated && (
          <p className="text-[11.5px] text-ink-400" data-testid="guitar-unsure-text">
            It’s a best guess. Tap a note to fix its string, or delete it.
            {unsure > 0 ? ` A dotted yellow edge marks the ${unsure} note${unsure === 1 ? '' : 's'} the model was least sure of.` : ''}
          </p>
        )}
        {transcribed ? (
          <>
            <Button size="sm" variant="subtle" icon={<Undo2 size={14} />} onClick={heard} disabled={!moved} data-testid="guitar-back-to-heard">
              Back to what the model heard
            </Button>
            <p className="text-[11.5px] text-ink-400">{moved ? `Puts the ${moved} moved note${moved === 1 ? '' : 's'} back on their first string.` : 'Nothing moved yet.'}</p>
          </>
        ) : (
          <>
            <Select<FingeringStyle> label="Fingering" value={style} options={STYLE_OPTIONS} onChange={setStyle} />
            <Button size="sm" variant="subtle" icon={<RotateCcw size={14} />} onClick={redo}>
              Redo strings and frets
            </Button>
            <p className="text-[11.5px] text-ink-400">Picks new strings for every note you didn’t fix yourself.</p>
          </>
        )}
      </Section>
      <Section title="Piano notes">
        <p className="text-[11.5px] text-ink-300">Video, MIDI, sheet music and audio exports use the piano notes, not this tab.</p>
        {transcribed ? (
          <>
            <Button size="sm" variant="subtle" icon={<Piano size={14} />} onClick={rebuildPiano} data-testid="guitar-rebuild-piano">
              Rebuild piano notes from the tab
            </Button>
            <p className="text-[11.5px] text-ink-400">After fixing notes here, so the piano and the exports match.</p>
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
