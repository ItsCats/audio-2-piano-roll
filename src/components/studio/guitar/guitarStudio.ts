/**
 * Everything the Studio loads for a song with a guitar part, as one lazy chunk: the Guitar view, its
 * panel tab and the guitar voice (the part's sound) the player uses while the view shows.
 */
import type { PlaybackController, PlayerVoice } from '../../../lib/audio/player';
import type { Note } from '../../../lib/music/types';
import type { SongGuitar } from '../../../lib/guitar/types';
import { GuitarSynth } from '../../../lib/guitar/synth';
import { activePart, partSound } from '../../../lib/guitar/sanitize';
import { guitarPlayNotes } from '../../../lib/guitar/convert';

export { GuitarView } from './GuitarView';
export { GuitarPanel } from './GuitarPanel';
export { hearHow, needsHearing } from '../../../lib/guitar/hear';
export { matchTone, toneOf } from '../../../lib/guitar/tone';
export { GuitarSoundPanel, GuitarSongPanel } from './GuitarSidePanels';

export interface GuitarStudioVoice extends PlayerVoice {
  setVolume(v: number): void;
  dispose(): void;
  /** the equalizer that matches the recording's guitar (null: the sound's own tone) */
  setTone(tone: readonly number[] | null): void;
  /** The notes the player schedules for the active part (and the synth learns their strings and the part's sound). */
  playNotes(g: SongGuitar): Note[];
}

export function createGuitarVoice(player: PlaybackController): GuitarStudioVoice {
  // silent until the Studio sets its volume: only the part's own sound is ever downloaded, and only when it's heard
  const synth = new GuitarSynth(player.ctx, player.output, 0);
  synth.speed = () => player.opts.rate;
  return Object.assign(synth, {
    playNotes(g: SongGuitar): Note[] {
      const part = activePart(g);
      const notes = part?.notes ?? [];
      synth.setSound(partSound(part));
      synth.setStrings(notes);
      return guitarPlayNotes(notes);
    },
  });
}
