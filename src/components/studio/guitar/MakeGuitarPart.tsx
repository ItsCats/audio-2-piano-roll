/**
 * "Show as guitar" in the Notes tab (songs without a guitar part): the piano notes of the current level,
 * fingered for guitar. Its own small chunk: a piano song never loads the Guitar view's code for it.
 */
import { useState } from 'react';
import { Guitar } from 'lucide-react';
import { Button, Section } from '../../ui';
import { useStudio } from '../../../state/studioStore';
import { useGuitarUi } from '../../../state/guitarUi';
import { partFromPiano } from '../../../lib/guitar/convert';
import { hasGuitarPart } from '../../../lib/guitar/sanitize';
import { toast } from '../../../state/toastStore';

export function MakeGuitarPart() {
  const song = useStudio((s) => s.song);
  const difficulty = useStudio((s) => s.difficulty);
  const [busy, setBusy] = useState(false);
  if (!song || hasGuitarPart(song)) return null;
  const make = () => {
    setBusy(true);
    try {
      const part = partFromPiano(song, difficulty);
      if (!part.notes.length) {
        toast.warn('No notes to show as guitar', 'This level has no notes a guitar can play.');
        return;
      }
      const st = useStudio.getState();
      // the Guitar view has no edit mode: leave the piano's first
      st.setEditMode(false);
      // (a song may already hold guitar parts from a newer version of the app: they stay)
      st.editSong((s) => ({ guitar: s.guitar ? { ...s.guitar, parts: [...s.guitar.parts, part], active: part.id } : { v: 1, parts: [part] } }));
      useGuitarUi.getState().set({ view: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Guitar">
      <p className="text-[12.5px] text-ink-200">See these notes as guitar tab, with strings and frets picked for you.</p>
      <Button size="sm" variant="subtle" icon={<Guitar size={15} />} onClick={make} disabled={busy} data-testid="make-guitar-part">
        Show as guitar
      </Button>
    </Section>
  );
}
