/** The guitar sounds' names for the Import page and the Guitar panel (no audio code here). */
import type { GuitarSound } from './types';

export type { GuitarSound };

/** The four guitar sounds: short names (for the buttons) and what each one is. */
export const GUITAR_SOUND_OPTIONS: { value: GuitarSound; label: string; name: string; hint: string }[] = [
  { value: 'acoustic', label: 'Acoustic', name: 'Acoustic', hint: 'An acoustic guitar.' },
  { value: 'clean', label: 'Clean', name: 'Clean electric', hint: 'An electric guitar with no distortion.' },
  { value: 'crunch', label: 'Crunch', name: 'Crunch (light drive)', hint: 'An electric guitar with a light, crunchy drive, like classic rock.' },
  { value: 'distorted', label: 'Distorted', name: 'Distorted', hint: 'A heavy distorted electric guitar, like rock and metal solos.' },
];
