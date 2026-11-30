/** The model an import option runs, with its note-extraction settings (slots.ts says which file it is). */
import { decodeParams, type DecodeParams } from './decode';
import { rescueSettings, type RescueSettings } from './rescue';
import { GUITAR_MODELS, GUITAR_MODEL_SLOTS, type GuitarModelFile, type GuitarModelSlot } from './slots';

export { GUITAR_MODELS, GUITAR_MODEL_SLOTS, type GuitarModelFile, type GuitarModelSlot } from './slots';

export function modelFor(slot: GuitarModelSlot): { id: string; model: GuitarModelFile; params: DecodeParams; rescue: RescueSettings | null } {
  const id = GUITAR_MODEL_SLOTS[slot];
  const model = GUITAR_MODELS[id];
  if (!model) throw new Error(`No guitar model "${id}" is shipped.`);
  return { id, model, params: decodeParams(model.decoding), rescue: rescueSettings(model.rescue) };
}
