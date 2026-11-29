/**
 * Guitar files with tab: MusicXML with <technical> string/fret on a tab staff (the usual guitar layout:
 * the part written twice, as notes and as tab), its tuning and capo; the song gets a guitar part with
 * the file's own strings and frets, repeats played in order.
 */
import { describe, expect, it } from 'vitest';
import { importMusicXml } from '../../src/lib/score';
import { guitarPartsFromScore, tuningName } from '../../src/lib/guitar/importTab';

// drop D, capo 2; written an octave above sounding (as guitar music is); a repeat over both bars
const STEPS: Record<number, [string, number, number]> = {}; // midi -> step, alter, octave
for (const [n, s, a] of [[0, 'C', 0], [1, 'C', 1], [2, 'D', 0], [3, 'E', -1], [4, 'E', 0], [5, 'F', 0], [6, 'F', 1], [7, 'G', 0], [8, 'A', -1], [9, 'A', 0], [10, 'B', -1], [11, 'B', 0]] as const)
  for (let o = 1; o <= 7; o++) STEPS[(o + 1) * 12 + n] = [s, a, o];
const pitch = (soundingMidi: number) => {
  const [s, a, o] = STEPS[soundingMidi + 12];
  return `<pitch><step>${s}</step>${a ? `<alter>${a}</alter>` : ''}<octave>${o}</octave></pitch>`;
};
// tuning string 1..6 (high to low): E4 B3 G3 D3 A2 D2
const TUNING = [64, 59, 55, 50, 45, 38];
const CAPO = 2;
const sound = (string: number, fret: number) => TUNING[string - 1] + CAPO + fret;
const note = (string: number, fret: number, staff: number, chord = false, dur = 2) =>
  `<note>${chord ? '<chord/>' : ''}${pitch(sound(string, fret))}<duration>${dur}</duration><voice>${staff === 1 ? 1 : 5}</voice><type>quarter</type><staff>${staff}</staff>${
    staff === 2 ? `<notations><technical><string>${string}</string><fret>${fret}</fret></technical></notations>` : ''
  }</note>`;
const bar = (notes: [number, number, boolean?][]) =>
  notes.map(([s, f, c]) => note(s, f, 1, !!c)).join('') + '<backup><duration>8</duration></backup>' + notes.map(([s, f, c]) => note(s, f, 2, !!c)).join('');
const BAR1: [number, number, boolean?][] = [[6, 0], [5, 2], [4, 2], [3, 0], [2, 3, true]];
const BAR2: [number, number, boolean?][] = [[1, 5], [2, 7], [1, 0], [3, 4]];
const xml = `<?xml version="1.0"?><score-partwise version="4.0"><work><work-title>Tab test</work-title></work>
<part-list><score-part id="P1"><part-name>Lead Guitar</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves>
<clef number="1"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef><clef number="2"><sign>TAB</sign><line>5</line></clef>
<staff-details number="2"><staff-lines>6</staff-lines>
<staff-tuning line="1"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
<staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
<staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
<capo>2</capo></staff-details><transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose></attributes>
<direction><sound tempo="120"/></direction><barline location="left"><repeat direction="forward"/></barline>${bar(BAR1)}</measure>
<measure number="2">${bar(BAR2)}<barline location="right"><repeat direction="backward"/></barline></measure></part></score-partwise>`;

describe('guitar MusicXML: the file’s own tab', () => {
  const parsed = importMusicXml(xml, { fileName: 'tab.musicxml' });

  it('reads the tuning, the capo and the strings and frets, written once (not as notes and tab twice)', () => {
    expect(parsed.guitar).toHaveLength(1);
    const g = parsed.guitar![0];
    expect(g.name).toBe('Lead Guitar');
    expect(g.tuning).toEqual(TUNING);
    expect(g.capo).toBe(CAPO);
    // 9 notes per pass, two passes (the repeat)
    expect(g.notes).toHaveLength(18);
    const firstPass = g.notes.slice(0, 9).map((n) => [n.string, n.fret]);
    const key = (x: (number | null)[]) => x.join('/');
    expect(firstPass.map(key).sort()).toEqual([...BAR1, ...BAR2].map(([st, f]) => key([st, f])).sort());
    for (const n of g.notes) expect(n.midi).toBe(sound(n.string!, n.fret!));
    expect(tuningName(g.tuning)).toBe('D A D G B E');
  });

  it('the piano notes are the same notes once, split by pitch (the tab staff is not a left hand)', () => {
    expect(parsed.notes).toHaveLength(18);
    const low = parsed.notes.find((n) => n.midi === sound(6, 0))!;
    expect(low.hand).toBe('L');
  });

  it('becomes a guitar part with exactly those strings and frets', () => {
    const [part] = guitarPartsFromScore(parsed.guitar!, parsed.format);
    expect(part.source).toEqual({ kind: 'tab-file', format: 'musicxml' });
    expect(part.tuning).toEqual(TUNING);
    expect(part.capo).toBe(CAPO);
    expect(part.notes).toHaveLength(18);
    for (const n of part.notes) expect(n.midi).toBe(TUNING[n.string - 1] + CAPO + n.fret);
    const bar2 = part.notes.filter((n) => n.start >= 2 && n.start < 4).map((n) => [n.string, n.fret]);
    expect(bar2).toEqual(BAR2.map(([s, f]) => [s, f]));
    expect(part.estimated).toBe(false);
  });

  it('a guitar file without tab numbers gets strings picked for it; a plain score has no guitar part', () => {
    const noTab = xml.replace(/<notations><technical>.*?<\/technical><\/notations>/g, '');
    const p = importMusicXml(noTab, { fileName: 'notab.musicxml' });
    const [part] = guitarPartsFromScore(p.guitar!, p.format);
    expect(part.notes.length).toBe(18);
    for (const n of part.notes) expect(n.midi).toBe(TUNING[n.string - 1] + CAPO + n.fret);
    const plain = xml.replace(/<staff-details[\s\S]*?<\/staff-details>/, '').replace(/<notations>.*?<\/notations>/g, '').replace('<sign>TAB</sign><line>5</line>', '<sign>F</sign><line>4</line>');
    expect(importMusicXml(plain, { fileName: 'plain.musicxml' }).guitar).toBeUndefined();
  });
});
