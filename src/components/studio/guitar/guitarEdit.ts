/** Changing the shown guitar part as one undo step (small on purpose: no view code). */
import { useStudio } from '../../../state/studioStore';
import { activePart, withPart } from '../../../lib/guitar/sanitize';
import type { GuitarPart } from '../../../lib/guitar/types';

/** Replace the active part (the song's other parts, newer ones included, stay as they are). */
export function editActivePart(fn: (part: GuitarPart) => GuitarPart): void {
  useStudio.getState().editSong((s) => {
    const g = s.guitar;
    const part = activePart(g);
    if (!g || !part) return {};
    return { guitar: withPart(g, fn(part)) };
  });
}
