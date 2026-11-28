/** String and fret assignment (lib/guitar/fingering.ts) and piano ↔ guitar conversion (lib/guitar/convert.ts). */
import { describe, expect, it } from 'vitest';
import { assignFingering, assignFingers, FINGERING_PRESETS } from '../../src/lib/guitar/fingering';
import { alternatives, backToHeard, guitarToPiano, partFromNotes, refinger, withHeard } from '../../src/lib/guitar/convert';
import { partRefreshedFromPiano, pianoFromPart } from '../../src/lib/guitar/partOps';
import type { Song } from '../../src/lib/music/types';
import { STANDARD_TUNING, openPitch, positionsFor } from '../../src/lib/guitar/tuning';
import type { GuitarNote } from '../../src/lib/guitar/types';

const chord = (t: number, midis: number[], dur = 1) => midis.map((midi) => ({ midi, start: t, dur }));
const fretOf = (s: number, midi: number) => midi - openPitch(STANDARD_TUNING, s);

describe('assignFingering', () => {
  it('every note gets a string and fret that sound its pitch, one note per string in a chord', () => {
    // C major (x32010) then G major (320003), as the piano would give them
    const notes = [...chord(0, [48, 52, 55, 60, 64]), ...chord(1, [43, 47, 50, 55, 59, 67])];
    const res = assignFingering(notes);
    res.forEach((p, i) => {
      expect(p).not.toBeNull();
      expect(openPitch(STANDARD_TUNING, p!.string) + p!.fret).toBe(notes[i].midi);
    });
    for (const t of [0, 1]) {
      const strings = res.filter((_, i) => notes[i].start === t).map((p) => p!.string);
      expect(new Set(strings).size).toBe(strings.length);
    }
  });

  it('finds the open-position C chord shape', () => {
    const res = assignFingering(chord(0, [48, 52, 55, 60, 64]));
    expect(res.map((p) => `${p!.string}:${p!.fret}`)).toEqual(['5:3', '4:2', '3:0', '2:1', '1:0']);
  });

  it('keeps a melody in one hand position instead of jumping to the lowest fret', () => {
    // A minor pentatonic run around the 5th fret: A3 C4 D4 E4 G4 A4
    const run = [57, 60, 62, 64, 67, 69].map((midi, i) => ({ midi, start: i * 0.25, dur: 0.25 }));
    const res = assignFingering(run);
    const frets = res.map((p) => p!.fret);
    expect(Math.max(...frets) - Math.min(...frets.filter((f) => f > 0))).toBeLessThanOrEqual(4);
  });

  it('honours notes fixed by the user', () => {
    const notes = [{ midi: 64, start: 0, dur: 1, string: 2, fret: 5, fixed: true }];
    expect(assignFingering(notes)).toEqual([{ string: 2, fret: 5 }]);
  });

  it('returns null for pitches the guitar cannot play', () => {
    expect(assignFingering([{ midi: 30, start: 0, dur: 1 }])).toEqual([null]);
  });

  it('the beginner preset prefers the open position', () => {
    const notes = [{ midi: 59, start: 0, dur: 1 }];
    expect(assignFingering(notes, STANDARD_TUNING, 0, FINGERING_PRESETS.beginner)).toEqual([{ string: 2, fret: 0 }]);
  });
});

describe('assignFingers', () => {
  it('one finger per fret from the hand position, none on open strings', () => {
    const notes: GuitarNote[] = [
      { id: 1, midi: 57, start: 0, dur: 1, vel: 1, string: 4, fret: 7 },
      { id: 2, midi: 59, start: 0.5, dur: 1, vel: 1, string: 4, fret: 9 },
      { id: 3, midi: 64, start: 1, dur: 1, vel: 1, string: 1, fret: 0 },
    ];
    expect(assignFingers(notes).map((n) => n.finger)).toEqual([1, 3, undefined]);
  });
});

describe('conversion', () => {
  it('piano notes outside the guitar range move by octaves; the part plays the right pitches', () => {
    const part = partFromNotes(
      [
        { midi: 28, start: 0, dur: 1, vel: 0.5 }, // E1 → E2
        { midi: 100, start: 1, dur: 1, vel: 0.5 }, // E7 → E5 or lower
        { midi: 60, start: 2, dur: 1, vel: 0.5 },
      ],
      { kind: 'from-piano', level: 'hard' },
    );
    expect(part.notes.map((n) => n.midi)).toEqual([40, 76, 60]);
    for (const n of part.notes) expect(fretOf(n.string, n.midi)).toBe(n.fret);
  });

  it('guitar notes become piano notes with hands', () => {
    const notes: GuitarNote[] = [
      { id: 1, midi: 40, start: 0, dur: 1, vel: 1, string: 6, fret: 0 },
      { id: 2, midi: 76, start: 0, dur: 1, vel: 1, string: 1, fret: 12 },
    ];
    const piano = guitarToPiano(notes, 2);
    expect(piano.map((n) => [n.midi, n.hand])).toEqual([
      [40, 'L'],
      [76, 'R'],
    ]);
  });

  it('alternatives list every string that plays the pitch', () => {
    expect(alternatives({ tuning: [...STANDARD_TUNING], capo: 0 }, { midi: 64 }, 19)).toEqual([
      { string: 1, fret: 0 },
      { string: 2, fret: 5 },
      { string: 3, fret: 9 },
      { string: 4, fret: 14 },
      { string: 5, fret: 19 },
    ]);
    expect(positionsFor(64, STANDARD_TUNING, 0, 19)[0]).toEqual({ string: 1, fret: 0 });
  });
});

describe('part operations', () => {
  it('refinger keeps a note it cannot place where it was', () => {
    const part = partFromNotes([{ midi: 60, start: 0, dur: 1, vel: 0.5 }], { kind: 'from-piano', level: 'hard' });
    // a note above the highest fret the search uses, put by hand on the 23rd fret
    part.notes.push({ id: 9, midi: 87, start: 1, dur: 1, vel: 0.5, string: 1, fret: 23 });
    const out = refinger(part);
    expect(out.notes.find((n) => n.id === 9)).toMatchObject({ string: 1, fret: 23 });
  });

  it('a moved transcribed note remembers where the model heard it, and goes back there', () => {
    const part = { ...partFromNotes([{ midi: 64, start: 0, dur: 1, vel: 0.5 }], { kind: 'from-piano', level: 'hard' }), source: { kind: 'transcribed' as const, input: 'guitar' as const, model: 'high' as const, modelId: 'm' } };
    const n0 = { ...part.notes[0], string: 1, fret: 0 };
    const moved = { ...withHeard(part, n0, 2, 5), fixed: true as const };
    expect(moved.heard).toEqual({ string: 1, fret: 0 });
    // moving it again keeps the first place
    expect(withHeard(part, moved, 3, 9).heard).toEqual({ string: 1, fret: 0 });
    const back = backToHeard({ ...part, notes: [moved] }).notes[0];
    expect(back).toMatchObject({ string: 1, fret: 0 });
    expect(back.heard).toBeUndefined();
    expect(back.fixed).toBeUndefined();
    // a part made from the piano notes has nothing to go back to
    expect(withHeard({ source: { kind: 'from-piano', level: 'hard' } }, n0, 2, 5).heard).toBeUndefined();
  });

  it('piano notes rebuilt from the tab, and the tab refreshed from the piano notes', () => {
    const tempo = { bpm: 120, beats: [0, 0.5, 1, 1.5, 2], beatsPerBar: 4, downbeatIndex: 0, confidence: 1, source: 'midi' as const };
    const arr = (midi: number) => ({ notes: [{ id: 1, midi, start: 0, dur: 1, vel: 0.7, hand: 'R' as const }], pedal: [], edited: false, generatedAt: 0 });
    const part = partFromNotes([{ midi: 64, start: 0, dur: 1, vel: 0.5 }, { midi: 67, start: 1, dur: 1, vel: 0.5 }], { kind: 'from-piano', level: 'hard' });
    const song = {
      id: 's', title: 't', createdAt: 0, updatedAt: 0, duration: 3, source: { kind: 'midi' }, tempo,
      transcription: { method: 'midi-file', estimated: false, warnings: [] }, base: [], basePedal: [],
      arrangements: { easy: arr(60), medium: arr(60), hard: arr(62) }, hasAudio: false, hasPosteriors: false,
      guitar: { v: 1, parts: [part] },
    } as unknown as Song;
    const patch = pianoFromPart(song, part);
    expect(patch.base.map((n) => n.midi)).toEqual([64, 67]);
    expect(patch.arrangements.hard.notes.map((n) => n.midi)).toEqual([64, 67]);
    const re = partRefreshedFromPiano(song, part, 'hard').guitar!.parts[0];
    expect(re.id).toBe(part.id);
    expect(re.notes.map((n) => n.midi)).toEqual([62]);
  });
});
