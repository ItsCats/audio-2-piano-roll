/**
 * Published transcription-accuracy figures shown on the Accuracy page (/accuracy).
 *
 * Every number comes from the round-2 measurement of the final app (2026-11-11): the real
 * in-browser pipeline (tests/accuracy/transcribe.mjs, full recordings, "Full song" songs with
 * --separate --coi) scored by tests/accuracy/evaluate.py, melody_eval.py and inst_eval.py
 * (see tests/accuracy/README.md). "Before" = the baseline measurement of the earlier version
 * on the same recordings with the same scripts. Keep in sync with docs/TRANSCRIPTION.md.
 * Copyrighted test songs are described, never named or shared.
 *
 * SPECIALIST ("High-accuracy piano model", measured 2026-11-12): the browser engine through the
 * real app pipeline (transcribe.mjs --coi --presets specialist, whole recordings, 3 WASM threads, one run at a
 * time) scored by tests/accuracy/specialist_eval.py against the exact MIDI of the six MAESTRO pieces. Averages
 * use the 5 pieces in MAESTRO's TEST split only: the model was trained on the train split, and the Ballade
 * recording is in it (shown, flagged, not averaged). "Fast" = the "Piano solo" (Basic Pitch) run of round 2 on
 * the same files. Notes found by register / speed: round-2 register.py rules on the same 5 pieces.
 *
 * PIANO_MODELS (the three "Piano solo" models, measured 2026-12-04): the same way, transcribe.mjs --coi --presets
 * specialist-normal,specialist-fast on the same six recordings, scored by specialist_eval.py and the same register
 * rules next to the 2026-11-12 High accuracy and basic-model runs. Fast and Normal were trained by us on MAESTRO's
 * train split only (public/models/piano-student/README.md), so the same 5 test pieces are fair for them too.
 * "Basic model" = Basic Pitch, which "Piano solo" used before (and still uses where the piano models can't run).
 *
 * Later sections (2026-12-08 refresh) copy figures measured elsewhere, not a new run of the round-2 songs:
 * BAND_MODEL_EFFECT (pianoSpecialist/models.ts COVER_MODEL, public/models/c1/README.md, docs/TRANSCRIPTION.md 3b2;
 * its last note copies the README's version 2 fresh-set table, measured by the training kit, not through the app),
 * BARS_FROM_NOTES (public/models/barnet/README.md, theory.ts detectKey) and GUITAR_EFFECT (docs/TRANSCRIPTION.md 3e).
 * The round-2 song sections (the five sung songs, the instrumental track, separation, playability, speed) were
 * measured with the Full song method before the band model; they say so. TEST_DATES lists when each part was
 * measured; ACCURACY_UPDATED is when the page last changed.
 */
export const ACCURACY_UPDATED = '2026-12-12';

/** When each part of the page was measured (shown in the footer, oldest first). */
export const TEST_DATES: { what: string; date: string }[] = [
  { what: 'Songs with a singer, the instrumental track, separation, playable levels and speed (older Full song method)', date: '2026-11-11' },
  { what: 'High accuracy piano model', date: '2026-11-12' },
  { what: 'Sheet music readers', date: '2026-11-13' },
  { what: '“Remove singing and drums” and Full song + piano model', date: '2026-11-14' },
  { what: 'Guitar tabs', date: '2026-11-28 to 2026-12-01' },
  { what: 'Fast and Normal piano models', date: '2026-12-04' },
  { what: 'Band model', date: '2026-12-05' },
  { what: 'Splitters with the band model, bars and time signatures', date: '2026-12-08' },
  { what: 'Band cover model', date: '2026-12-10' },
  { what: 'Band cover model, version 2 (fresh test songs, the app’s cover code)', date: '2026-12-12' },
];

export interface GlanceCard {
  icon: 'piano' | 'mic' | 'bass' | 'timer';
  value: string;
  label: string;
  sub: string;
}

export const AT_A_GLANCE: GlanceCard[] = [
  {
    icon: 'piano',
    value: '96%',
    label: 'Notes right on concert piano',
    sub: '“Piano solo” with the Normal piano model (the default): 5 recorded performances with an exact answer key, 90–99% per piece. Fast: 94%, High accuracy: 98%. The basic model (Full song, Sensitive): 81%.',
  },
  {
    icon: 'mic',
    value: '50%',
    label: 'Easy right hand plays the singer’s note',
    sub: 'Share of sung moments, 5 full songs with “Separate vocals & drums”. Was 19%; best possible ≈ 62%.',
  },
  {
    icon: 'bass',
    value: '71%',
    label: 'Easy left hand on the bass note',
    sub: 'Same 5 songs (was 52%). On the instrumental band track: 49% (was 30%).',
  },
  {
    icon: 'timer',
    value: '6 s · 1 min',
    label: 'Per minute of audio',
    sub: 'Piano solo (Normal piano model) / Full song with separation, in the browser on a 4-core CPU (3 threads). Full song without separation: 7 s. Separation needs about 2 GB of memory.',
  },
];

export interface MaestroRow {
  piece: string;
  detail: string;
  notes: number;
  /** note F1 (pitch exact, onset ±50 ms) with the "Piano solo" preset */
  f1: number;
  precision: number;
  recall: number;
  f1Sensitive: number;
  /** "Piano solo" F1 of the earlier version */
  before: number;
}

/** MAESTRO v3 performances (exact Disklavier MIDI), full length. */
export const MAESTRO_ROWS: MaestroRow[] = [
  { piece: 'J. S. Bach: Prelude & Fugue in D major, BWV 850', detail: '2:56 · clear counterpoint · used for tuning', notes: 1498, f1: 0.92, precision: 0.94, recall: 0.91, f1Sensitive: 0.9, before: 0.91 },
  { piece: 'Debussy: Des pas sur la neige', detail: '4:12 · slow and very soft · used for tuning', notes: 366, f1: 0.9, precision: 0.9, recall: 0.89, f1Sensitive: 0.86, before: 0.89 },
  { piece: 'Mozart: Sonata in F major, K. 280, 1st mvt.', detail: '3:14 · fast scales and Alberti bass · used for tuning', notes: 1832, f1: 0.87, precision: 0.94, recall: 0.82, f1Sensitive: 0.88, before: 0.86 },
  { piece: 'Chopin: Nocturne in F major, Op. 15 No. 1', detail: '4:03 · stormy fast middle section · used for tuning', notes: 1780, f1: 0.75, precision: 0.88, recall: 0.66, f1Sensitive: 0.78, before: 0.75 },
  { piece: 'Chopin: Ballade No. 1 in G minor, Op. 23', detail: '8:32 · virtuoso, dense, wide range · used for tuning', notes: 5112, f1: 0.75, precision: 0.92, recall: 0.63, f1Sensitive: 0.78, before: 0.71 },
  { piece: 'Liszt: Waldesrauschen (Concert Étude No. 1)', detail: '3:41 · rapid soft figuration · NOT used for tuning, so the best guide to new songs', notes: 3297, f1: 0.62, precision: 0.94, recall: 0.46, f1Sensitive: 0.71, before: 0.57 },
];

export const MAESTRO_CAVEATS: { title: string; body: string }[] = [
  {
    title: 'What is found is usually right',
    body: 'When the app writes a note it is a real note 88–94% of the time. The misses are the problem: fast, soft passages lose many notes (Liszt: fewer than half found with the basic model’s “Piano solo” settings, 58% with “Sensitive”).',
  },
  {
    title: 'Fast notes',
    body: 'Notes in quick runs (10 or more notes a second) are found 57% of the time, against 78% for the rest (“Sensitive”: 68% vs 84%).',
  },
  {
    title: 'Very high and very low notes',
    body: 'The top octave (C6 and up) is now found 39% of the time (was 21%), 52% with “Sensitive”. The lowest notes (below C2) are rare in these pieces and mostly missed (15%).',
  },
  {
    title: 'Timing and note lengths',
    body: 'Correctly found notes start within 5 ms of the real key press (median; 90% within 12 ms), with no drift over a piece. Note lengths are much less accurate: the sustain pedal is not detected, and only about 15–45% of notes also end at the right time (it varies by piece).',
  },
  {
    title: 'Tuned on these pieces',
    body: 'The basic model’s “Piano solo” and “Sensitive” settings were tuned on five of these six pieces, so their scores are a little optimistic. Liszt was kept aside for testing and improved too (57% → 62%, “Sensitive” 67% → 71%).',
  },
  {
    title: 'Easy level',
    body: 'Measured against the top voice of the answer key, the Easy right hand plays the tune’s note (any octave) in 45% of the moments the tune sounds (was 39%), and jumps more than an octave in only 1.4% of its steps (was 3.5%). Counted note by note, the notes it picks match the tune a little more often too (58% → 63%).',
  },
];

export interface SpecialistRow {
  piece: string;
  /** note F1 (pitch exact, onset ±50 ms): High accuracy model / basic model (Basic Pitch with the "Piano solo" settings) */
  f1: number;
  f1Fast: number;
  /** onset + offset F1 (end within 20 % of the note's length, at least 50 ms; pedal-extended answer key) */
  ends: number;
  endsFast: number;
  /** Pearson correlation of the played and the transcribed loudness (velocity) of matched notes */
  velR: number;
  velRFast: number;
  /** the recording is in the model's training data (MAESTRO train split): optimistic, not averaged */
  inTraining?: boolean;
}

/** "High accuracy" piano model vs the basic model on the MAESTRO pieces above (same recordings). */
export const SPECIALIST_ROWS: SpecialistRow[] = [
  { piece: 'J. S. Bach: Prelude & Fugue, BWV 850', f1: 0.9957, f1Fast: 0.9234, ends: 0.9121, endsFast: 0.3664, velR: 0.967, velRFast: 0.546 },
  { piece: 'Debussy: Des pas sur la neige', f1: 0.985, f1Fast: 0.8953, ends: 0.7367, endsFast: 0.168, velR: 0.964, velRFast: 0.47 },
  { piece: 'Mozart: Sonata K. 280, 1st mvt.', f1: 0.9926, f1Fast: 0.8746, ends: 0.9406, endsFast: 0.4306, velR: 0.984, velRFast: 0.728 },
  { piece: 'Chopin: Nocturne Op. 15 No. 1', f1: 0.9678, f1Fast: 0.7514, ends: 0.8781, endsFast: 0.3307, velR: 0.97, velRFast: 0.709 },
  { piece: 'Liszt: Waldesrauschen', f1: 0.9411, f1Fast: 0.6195, ends: 0.7486, endsFast: 0.1614, velR: 0.952, velRFast: 0.556 },
  { piece: 'Chopin: Ballade No. 1, Op. 23', f1: 0.9806, f1Fast: 0.7501, ends: 0.9242, endsFast: 0.2686, velR: 0.972, velRFast: 0.684, inTraining: true },
];

export const SPECIALIST = {
  title: 'High accuracy piano model',
  intro:
    'The most accurate of the three piano models: ByteDance’s high-resolution piano transcription model (Kong et al., 2021), trained only on piano recordings, running in your browser. Measured on the same answer-key recordings as above, whole pieces, transcribed through the app. The averages leave out the Ballade: that recording was part of the model’s training data, so its score would look better than it really is.',
  /** means over the 5 MAESTRO test-split pieces (not the Ballade) */
  mean: { f1: 0.9764, f1Fast: 0.8128, ends: 0.8432, endsFast: 0.2914, velR: 0.967, velRFast: 0.602 },
  /** notes found, pooled over the same 5 pieces (8,773 notes) */
  found: [
    { what: 'All notes', before: '67%', after: '96%', note: 'and 98% of the notes it writes are real (basic model: 92%)' },
    { what: 'Notes in fast runs (10 or more a second)', before: '58%', after: '94%', note: '5,282 notes; “Sensitive”: 68%' },
    { what: 'Top octave (C6 and up)', before: '36%', after: '88%', note: '852 notes; “Sensitive”: 47%' },
    { what: 'Lowest notes (below C2)', before: '28%', after: '78%', note: 'only 60 such notes in these pieces' },
    { what: 'The softest third of the notes', before: '57%', after: '91%' },
  ] as CompareRow[],
  /** speed, memory and download: 11 whole recordings (6 MAESTRO + 5 other piano recordings), 4-core CPU */
  cost: [
    { what: 'Time per minute of audio, 3 processor threads', before: '≈ 7 s', after: '≈ 38 s', note: '36–41 s on 11 recordings: a 4-minute piece takes about 2½ minutes' },
    { what: 'With one thread (Safari, and pages without cross-origin isolation)', before: '≈ 7 s', after: '≈ 97 s', note: 'Mozart, 3:14 piece: 5¼ minutes, the same notes as with 3 threads' },
    { what: 'On an iPhone (one test, an 8-minute piece)', before: 'n/a', after: '≈ 9 min', note: 'About 70 s per minute of audio, timed by hand by a user (2026-11-12); it finished without problems. Older phones may be slower' },
    { what: 'Peak memory of the browser tab', before: '0.4–0.7 GB', after: '0.8–0.9 GB', note: 'About 0.7 GB more than the tab uses before an import (0.66–0.75 GB measured), more for very long recordings; freed when it is done' },
    { what: 'Download', before: 'included', after: '41 MB, once', note: 'Kept in the browser’s cache; it also needs the app’s 15 MB WebAssembly engine, shared with vocal separation' },
  ] as CompareRow[],
  useWhen: [
    'Solo piano recordings when you want the notes as close to exact as we can get: it finds about half of the notes Normal misses, most of all in fast runs, very high and very low passages, and its notes end closer to where they really stop.',
    'On a computer, or on a phone if you can wait: on an iPhone an 8-minute piece took about 9 minutes (one test). It needs a lot of memory, so songs over 6 minutes might not work on phones with little memory.',
  ],
  skipWhen: [
    'Most songs: Normal gets 96% of the notes in about a sixth of the time (and Fast 94% in under a tenth), with less memory.',
    'Songs with vocals, drums or a band: the piano models only know the piano, so use “Full song” (or tick “Remove singing and drums” under Piano solo).',
    'When you want to re-tune detection with the sliders afterwards: piano-model notes cannot be re-tuned; the “Sensitive” preset uses the basic model, which can.',
  ],
  notes: [
    'It was trained on other performances from the same dataset (Yamaha Disklavier concert grands, similar recording setup), so on very different pianos, rooms or home recordings expect lower numbers than these.',
    '“Notes that also end right” counts where each note stops ringing (sustain pedal included), which this model hears well. The Studio shows its notes as long as each key is held instead (Notes → Note length: As played), with the pedal heard in the recording keeping them ringing: about half of the notes then end within 20% of the real key release (was 25–31%), and the right hand holds about 2 notes at a time instead of 3–4, close to the real performances (15 pieces).',
    'The browser version gives the same notes as the original Python version of the model: 99.7–100% of notes on the six answer-key recordings, 96–99% on our 5 other piano recordings (MP3 files, which the browser decodes slightly differently). On those 5 that only checks the browser version, not its accuracy: we have no independent answer key for them.',
  ],
};

/** note F1 or onset+offset F1 of each engine on one piece */
export interface EngineScores {
  basic: number;
  fast: number;
  normal: number;
  high: number;
}

export interface PianoModelRow {
  piece: string;
  /** note F1 (pitch exact, onset ±50 ms) */
  f1: EngineScores;
  /** onset + offset F1 (as SPECIALIST_ROWS) */
  ends: EngineScores;
  /** the recording is in the piano models' training data (MAESTRO train split): optimistic, not averaged */
  inTraining?: boolean;
}

/**
 * "Piano solo" has three piano models (src/lib/pianoSpecialist/models.ts): Fast and Normal (ours, small students of
 * High accuracy) and High accuracy (ByteDance's). Same recordings, same app pipeline, same scoring as above.
 */
export const PIANO_MODEL_SCORES = {
  title: 'Piano solo: Fast, Normal and High accuracy',
  intro:
    'Piano solo now turns the recording into notes with a piano model, and you pick which one. Normal (the default) and Fast are our own small models: we trained them to copy the High accuracy model, so they are much smaller and quicker but miss a few more notes. Same 5 answer-key recordings as above, whole pieces, through the app. The basic model is the one Piano solo used before (it still does “Full song” and “Sensitive”).',
  rows: [
    { piece: 'J. S. Bach: Prelude & Fugue, BWV 850', f1: { basic: 0.9234, fast: 0.986, normal: 0.99, high: 0.996 }, ends: { basic: 0.3664, fast: 0.738, normal: 0.811, high: 0.912 } },
    { piece: 'Debussy: Des pas sur la neige', f1: { basic: 0.8953, fast: 0.952, normal: 0.979, high: 0.985 }, ends: { basic: 0.168, fast: 0.558, normal: 0.713, high: 0.737 } },
    { piece: 'Mozart: Sonata K. 280, 1st mvt.', f1: { basic: 0.8746, fast: 0.976, normal: 0.984, high: 0.993 }, ends: { basic: 0.4306, fast: 0.853, normal: 0.892, high: 0.941 } },
    { piece: 'Chopin: Nocturne Op. 15 No. 1', f1: { basic: 0.7514, fast: 0.905, normal: 0.938, high: 0.968 }, ends: { basic: 0.3307, fast: 0.753, normal: 0.815, high: 0.878 } },
    { piece: 'Liszt: Waldesrauschen', f1: { basic: 0.6195, fast: 0.862, normal: 0.899, high: 0.941 }, ends: { basic: 0.1614, fast: 0.513, normal: 0.641, high: 0.749 } },
    { piece: 'Chopin: Ballade No. 1, Op. 23', f1: { basic: 0.7501, fast: 0.919, normal: 0.943, high: 0.981 }, ends: { basic: 0.2686, fast: 0.781, normal: 0.842, high: 0.924 }, inTraining: true },
  ] as PianoModelRow[],
  /** means over the 5 MAESTRO test-split pieces (not the Ballade) */
  mean: { f1: { basic: 0.813, fast: 0.936, normal: 0.958, high: 0.976 }, ends: { basic: 0.291, fast: 0.683, normal: 0.774, high: 0.843 } } as { f1: EngineScores; ends: EngineScores },
  /** notes found, pooled over the same 5 pieces (8,773 notes): basic / Fast / Normal / High accuracy */
  found: [
    { what: 'All notes', values: ['67%', '88%', '92%', '96%'], note: 'Of the notes each writes, 92% / 97% / 98% / 98% are real' },
    { what: 'Notes in fast runs (10 or more a second)', values: ['58%', '84%', '89%', '94%'], note: '5,282 notes' },
    { what: 'Top octave (C6 and up)', values: ['36%', '74%', '78%', '88%'], note: '852 notes' },
    { what: 'Lowest notes (below C2)', values: ['28%', '53%', '60%', '78%'], note: 'only 60 such notes in these pieces' },
    { what: 'The softest third of the notes', values: ['57%', '80%', '84%', '91%'] },
  ] as { what: string; values: [string, string, string, string]; note?: string }[],
  /** cost on the same recordings (6 MAESTRO, 3 to 8½ minutes), 4-core CPU */
  cost: [
    { what: 'Time per minute of audio, 3 processor threads', values: ['≈ 7 s', '≈ 3 s', '≈ 6 s', '≈ 38 s'], note: 'Whole import, decoding and arranging included: a 4-minute piece takes about 11 s / 23 s / 2½ min with the piano models' },
    { what: 'With one thread (Safari, iPhone)', values: ['≈ 7 s', '≈ 7 s', '≈ 15 s', '≈ 97 s'], note: 'Fast and Normal: the model alone on 2 pieces (6.5 s and 14.3 s); add about half a second for the rest of the import. They have not been timed on a phone yet; one iPhone test of High accuracy ran a little faster than this computer with one thread' },
    { what: 'Peak memory of the browser tab', values: ['0.4–0.7 GB', '0.5–0.6 GB', '0.5 GB', '0.8–0.9 GB'], note: 'Fast and Normal use about as much as the basic model' },
    { what: 'Download', values: ['included', '2.6 MB', '6.1 MB', '41 MB'], note: 'Once, then kept in the browser’s cache (plus the app’s 15 MB WebAssembly engine, shared by all three and vocal separation)' },
  ] as { what: string; values: [string, string, string, string]; note?: string }[],
  howTo: 'Import → Piano solo → Piano model: Fast, Normal or High accuracy (your choice is remembered).',
  notes: [
    'The averages leave out the Ballade: that recording was part of the training data of all three piano models, so its scores look better than they really are.',
    'All three learned from the same kind of recordings (Yamaha Disklavier concert grands, similar recording setup). On very different pianos, rooms or home recordings expect lower numbers than these. Fast and Normal were also trained with simulated rooms, phone microphones and noise: through a simulated “phone in a room” they lost only 0.2–0.3 points.',
    'Normal and Fast give the same notes in the browser as in Python (95.8% and 93.6% on these 5 pieces both ways).',
  ],
};

export interface RecordingRow {
  piece: string;
  detail: string;
  length: string;
  /** note F1 agreement with the piano-specialist model, "Piano solo" */
  agreement: number;
  agreementSensitive: number;
  before: number;
}

/** Solo piano recordings without an answer key, compared with the ByteDance piano transcriber. */
export const OTHER_PIANO_ROWS: RecordingRow[] = [
  { piece: 'Solo piano recording 1', detail: 'Solo piano · loud chords and octaves, fast runs', length: '7:17', agreement: 0.64, agreementSensitive: 0.69, before: 0.6 },
  { piece: 'Solo piano recording 2', detail: 'Solo piano · long, dense, wide range', length: '10:13', agreement: 0.72, agreementSensitive: 0.77, before: 0.68 },
  { piece: 'Solo piano recording 3', detail: 'Solo piano · soft, pedalled, rolled chords', length: '5:13', agreement: 0.65, agreementSensitive: 0.67, before: 0.61 },
  { piece: 'Solo piano recording 4', detail: 'Solo piano · Musopen recording (public domain)', length: '5:17', agreement: 0.61, agreementSensitive: 0.64, before: 0.58 },
  { piece: 'Jazz piano cover of a pop song', detail: 'Solo piano · swing, dense voicings', length: '1:57', agreement: 0.56, agreementSensitive: 0.63, before: 0.5 },
];

export interface SongRow {
  song: string;
  detail: string;
  /** octave-tolerant share of sung moments where the RH plays the sung note */
  easy: number;
  easyBefore: number;
  medium: number;
  mediumBefore: number;
  /** the singer's own pitch written as notes, scored the same way */
  best: number;
  /** Easy LH lowest note = the bass part's note (any octave), share of bass moments */
  bass: number;
  bassBefore: number;
}

export const SONG_ROWS: SongRow[] = [
  { song: 'Song 1', detail: 'Pop, sung chorus and rapped verses · 3:47', easy: 0.51, easyBefore: 0.25, medium: 0.58, mediumBefore: 0.3, best: 0.68, bass: 0.68, bassBefore: 0.49 },
  { song: 'Song 2', detail: 'Synth-pop, solo voice · 4:07', easy: 0.61, easyBefore: 0.22, medium: 0.62, mediumBefore: 0.25, best: 0.69, bass: 0.83, bassBefore: 0.57 },
  { song: 'Song 3', detail: 'Electronic, little singing · 1:30', easy: 0.48, easyBefore: 0.16, medium: 0.46, mediumBefore: 0.17, best: 0.58, bass: 0.78, bassBefore: 0.67 },
  { song: 'Song 4', detail: 'Funk band · 1:30', easy: 0.57, easyBefore: 0.24, medium: 0.61, mediumBefore: 0.31, best: 0.62, bass: 0.65, bassBefore: 0.48 },
  { song: 'Song 5', detail: 'Dense, loud band mix, the hardest · 4:47', easy: 0.34, easyBefore: 0.11, medium: 0.35, mediumBefore: 0.11, best: 0.56, bass: 0.62, bassBefore: 0.39 },
];

/** The round-2 song sections were measured before the band model (Full song's default since 2026-12-05). */
export const OLDER_METHOD_NOTE = 'Measured on 2026-11-11 with the older Full song method, before the band model.';

export const SONG_SUMMARY = {
  intro:
    'Five commercial songs with a singer, band and drums (we can’t share the audio). For every moment the singer sings, we check whether the Easy right hand plays the same note in any octave, because Easy and Medium move the tune into a comfortable right-hand octave on purpose. “Best possible” is the singer’s own pitch written out as notes and scored the same way: vibrato, slides and very short notes can’t be written as piano notes, so 100% is out of reach.',
  notes: [
    'On average the Easy right hand now follows the singer 50% of the sung moments (was 19%; best possible 62%), Medium 53% (was 23%). The left hand plays the bass part’s note 71% of the time (was 52%).',
    'A second, independent pitch tracker (pYIN) agrees on the direction: on clearly sung moments the Easy right hand matches the singer 70% of the time, against 30% before.',
    'The singer’s pitch was traced by AI tools (Demucs to separate the voice, CREPE to trace it), not written by hand. Piano2Vision itself uses neither. The melody settings were tuned on these same five songs, so expect somewhat lower results on other songs.',
    'Checked again on 2026-12-08 with the band model (the default since December 5): with the Best quality splitter the Easy right hand follows the singer 49% of the sung moments, with the Fast splitter 43%. The other numbers in this section were measured with the older Full song method.',
  ],
};

export interface CompareRow {
  what: string;
  before: string;
  after: string;
  note?: string;
}

export const INSTRUMENTAL = {
  title: 'Instrumental band track (no singer)',
  intro:
    'An anime soundtrack theme (about 3 minutes: bass, drums, piano and lead instruments, nobody singing). Separation correctly finds no vocals, so the Easy right hand plays the instruments’ tune: now one smooth lead line instead of hopping between the piano’s chord tops and the lead instrument. There is no written answer key for this track: the “tune” here is an estimate, the pitch of the lead instruments traced by an AI pitch tracker (pYIN) on a track separated with Demucs. Read these numbers as a rough guide.',
  rows: [
    { what: 'Easy right hand plays the lead tune’s note (any octave)', before: '34%', after: '40%', note: 'Best possible from the notes the app hears: 51%. On clearly audible lead moments: 42% → 51%.' },
    { what: 'Easy right hand steps that jump more than an octave', before: '8.4%', after: '0.8%' },
    { what: 'Easy left hand on the bass note', before: '30%', after: '49%' },
    { what: 'Drum hits turned into Easy left-hand notes', before: '2.4/min', after: '6.8/min', note: 'More than before: the left hand now follows the lowest notes closely and some of them are drum hits. A drum filter exists but stays off because it lowered bass accuracy.' },
  ] as CompareRow[],
  notes: [
    'The tune line and the drum and hand-reach rules were tuned on this track, so these numbers are in-sample. Most of the gain comes from the smoother line held on the beat. Counted note by note (ignoring how long notes are held), the notes chosen are about as often right as before (58% → 59%).',
    'In the instrumental breaks of the sung songs, where the right hand also switches to the instruments’ tune, we could not show an improvement. Those breaks are short and the estimated tune is unreliable there.',
    OLDER_METHOD_NOTE,
  ],
};

/**
 * "Full song" with the band model (pianoSpecialist/models.ts BAND_MODEL, measured 2026-12-05: the 19 scored Slakh2100
 * test songs Track00001-00020, never trained on; note F1, onset within 50 ms, every pitched instrument) and the
 * splitters (docs/TRANSCRIPTION.md "Fast split", measured 2026-12-08 through the app; memory: models.ts
 * BAND_CONSTRAINED_MAX_SECONDS).
 */
export const BAND_MODEL_EFFECT = {
  title: 'Full song with the band model (the default)',
  intro:
    'Since December 10, “Full song” uses our band cover model. It listens to the whole song, drums and singer included, and writes a piano cover you can play; it also finds the beats and bar lines. The singer’s tune, found in the separated singing, goes on top of the right hand. Measured through the app on 20 band songs made from MIDI files (Slakh2100), so every note is known, and on 25 test mixes of a real singer over a band song. The model never trained on any of them. “Before” is the earlier band model with our cover arranger (December 8).',
  rows: [
    { what: 'Hard: the right hand plays the tune', before: '68%', after: '75%', note: 'Tune notes played in any octave, 19 scored band songs, Best quality splitter. Fast splitter: 70% → 77%.' },
    { what: 'Hard: the left hand plays the bass note', before: '71%', after: '73%', note: 'Fast splitter: 70% → 73%.' },
    { what: 'Easy right hand plays the singer’s note', before: '44%', after: '58%', note: '25 sung mixes, Best quality splitter. Fast splitter: 40% → 53%. In the singer’s exact octave: 26% → 9%, because a low voice is played an octave up.' },
    { what: 'Bar lines start on beat 1', before: '62%', after: '72%', note: 'Downbeats found (F-score), band songs. The beats now come from the band model hearing the whole song, so both splitters score the same (Fast splitter before: 57%).' },
    { what: 'Whole import time per minute of song', before: '57 s', after: '55 s', note: 'Band songs, Best quality splitter, both run the same way on the same computer. Fast splitter: 14 → 13 s. Sung mixes: 85 → 72 s (Best quality), 25 → 23 s (Fast).' },
  ] as CompareRow[],
  notes: [
    'Hand stretch: Hard’s right hand now stays within an octave even counting the notes still held (0% of strikes wider; with the model’s notes used as they are: 4%). The left hand stays within a ninth.',
    'Hard’s notes that match a note the band plays (any octave, within 80 ms): 77% → 78% (Fast splitter: 76% → 78%). This is not the same test as the earlier “65% of notes right”, which counted every note the band model heard before the cover was made.',
    'These band songs are played by sampled instruments from MIDI, and the singers sing over a different song than the band plays, so real recordings will score lower.',
    'Phones use the Fast splitter by default. The band model has not been measured on a phone yet; on phones the Import page warns about songs over 10 minutes.',
    'December 12: the band cover model was updated (version 2), trained further for fuller chords with the tune always on top, and with real singers. The table above is version 1. On 20 new songs it never trained on, each with a real singer over it, through the app’s own cover code (Hard), version 1 → version 2: tune on top 65% → 69%, bass 70% → 73%, chord root 69% → 76%, bar lines on beat 1 69% → 74%, Easy follows the singer 33% → 42%, notes matching the band 75% → 74%. Hard now plays about 11 notes per second instead of 7.5, so it is fuller and harder to play.',
  ],
};

/**
 * Bars, time signature and pickup from the barline model (public/models/barnet/README.md, round 2, measured once
 * 2026-12-08 on the Gangqinpu test split, 503 played songs, never trained on; the "from audio" row uses
 * transcribed-looking versions of the same songs, not real recordings). Key: theory.ts detectKey on the Gangqinpu
 * validation split (492 songs), which its rule was tuned on.
 */
export const BARS_FROM_NOTES = {
  title: 'Bars and time signatures',
  intro:
    'The sheet music needs bar lines, a time signature and beat 1. For played-in MIDI files and songs made from audio, our barline model finds them. Measured on 503 played piano songs with their written scores (Gangqinpu test set), which the model never trained on.',
  rows: [
    { what: 'Bar lines found (within 70 ms), played-in MIDI files', before: '50%', after: '77%' },
    { what: 'Time signature right, played-in MIDI files', before: 'n/a', after: '81%' },
    { what: 'Pickup bar right, played-in MIDI files', before: 'n/a', after: '86%' },
    { what: 'Bar lines found (within 70 ms), songs from audio', before: '47%', after: '58%', note: 'Simulated: the same songs with missed, extra and chopped notes, like a transcription. Not real recordings.' },
    { what: 'Key signature right', before: 'n/a', after: '87%', note: '492 other played songs. The key rule was tuned on these same songs.' },
  ] as CompareRow[],
  notes: [
    'If the bars or the speed are off on a song from audio, fix them in one tap in the Notes tab: Tempo ×2 or ÷2, the time signature, or “Beat 1 is here”.',
    'MIDI files with a real tempo map and sheet music you import keep their own bars.',
  ],
};

/**
 * Guitar tabs (docs/TRANSCRIPTION.md 3e): string+fret F1. Tuning rows: 10 GuitarSet recordings (first 20 s,
 * 2026-11-30; the High column is the High accuracy model before 2026-12-01, which scored the same on clean
 * GuitarSet). Check-set rows: day 16's High accuracy model (2026-12-01), the check sets that picked it. Speed:
 * 2026-11-28, tests/e2e/guitar-timing.mjs.
 */
export const GUITAR_EFFECT = {
  title: 'Guitar tabs',
  intro:
    'For guitar, a note counts only when it is on the right string and fret and starts at the right time. Normal is the default; High accuracy is bigger and slower.',
  rows: [
    { what: 'Clean guitar recordings, in tune', before: '85%', after: '88%', note: '10 GuitarSet recordings. The models may have heard this player in training, so read it as a best case.' },
    { what: 'The same recordings 30 cents flat', before: '85%', after: '89%', note: 'The app measures the tuning and corrects it first. Without that: 70% / 78%.' },
    { what: 'Solo guitar check set', before: 'not measured', after: '75%', note: 'Real recorded guitar (Guitar-TECHS). The set used to pick the model, so a little optimistic.' },
    { what: 'Guitar inside a band (Full song)', before: 'not measured', after: '43%', note: 'Real guitar behind 2 synthesized bands, through the Best quality splitter' },
    { what: 'Time per minute of audio', before: '12–13 s', after: '16–18 s', note: '3 threads (one thread: 28–29 s / 39–45 s)' },
  ] as CompareRow[],
  notes: ['Bends are marked only when the app is sure: few false marks, but most bends go unmarked (about 8% marked on recorded check clips).'],
};

/**
 * "Full song + piano model" (opt-in, docs/TRANSCRIPTION.md §3c), measured 2026-11-14: the offline import path
 * on the browser's own posteriors with the in-browser piano model's notes, plain "Full song" → with the blend.
 * Band track: the instrumental track above (lead reference as above; keyboard part: a multi-instrument AI
 * transcriber's piano notes). Slakh: 15 synthesized band mixes with exact notes (4 more have a sung line and
 * do not blend). The thresholds were chosen on these same songs.
 */
export const PIANO_BLEND_EFFECT = {
  title: 'Full song + piano model (instrumental songs)',
  intro:
    'An option for instrumental songs: the high-accuracy piano model also listens to the separated instruments, and the notes it hears best (keyboard parts and the notes between the melody) are added to the Full song result. The melody line and the bass stay as they were. Measured on the instrumental band track above and on 15 synthesized band songs with an exact answer key.',
  rows: [
    { what: 'Hard right hand plays the lead tune’s exact note', before: '64%', after: '70%', note: 'Band track. Most of the added lead notes are inside a chord, under the top note: the tune you hear on top changes little (53% → 54%).' },
    { what: 'Medium / Easy right hand plays the lead tune’s exact note', before: '51% / 38%', after: '55% / 39%', note: 'Band track; no lead note lost at any level' },
    { what: 'The band’s keyboard part found', before: '24%', after: '36%', note: 'Band track, compared with an AI transcriber’s estimate of the piano part' },
    { what: 'Accompaniment parts found (piano, guitar, organ…)', before: '41%', after: '53%', note: 'Synthesized band songs, exact answer key' },
    { what: 'Lead tune found on Hard', before: '41%', after: '46%', note: 'Synthesized band songs; no song lower' },
    { what: 'Bass notes', before: 'unchanged', after: 'unchanged', note: 'The bass line is never changed' },
    { what: 'Notes per second (Hard / Medium / Easy)', before: 'n/a', after: '+29% / +13% / +2%', note: 'Band track' },
  ] as CompareRow[],
  notes: [
    'Opt-in: Import → Full song → tick “Add the high-accuracy piano model”. It needs in-browser separation and is not offered on phones and low-memory devices (about 0.8 GB more memory). Songs with singing and songs over 10 minutes get the standard Full song result.',
    'The settings were chosen on these same songs, so the numbers are in-sample. It does not fix notes played in the wrong octave.',
  ],
};

/**
 * "Remove singing and drums" under Piano solo (pipeline.ts transcribePianoPart): 60 s excerpts of 5 MAESTRO
 * test-split pieces (exact MIDI) mixed with the separated singing (and drums, bass, guitars and synths) of
 * 5 pop songs, through the app's real pipeline in Chromium; note F1, onset ±50 ms, mean over pieces.
 * Each cell: basic model / High accuracy piano model (Fast and Normal were not measured on these mixes). tests/accuracy/README.md has how.
 */
export const PIANO_PART_EFFECT = {
  title: 'Piano solo: “Remove singing and drums”',
  intro:
    'For songs with singing on top of piano. The song is split into singing, drums, bass and everything else, and only “everything else” is turned into notes, so the singer isn’t played on the piano. Measured on recordings of 5 concert pieces with an exact answer key, with the singing (and the drums, bass and other instruments) of 5 pop songs mixed in. Each cell: basic model / High accuracy piano model.',
  rows: [
    { what: 'Notes right: singing as loud as the piano', before: '55% / 59%', after: '78% / 88%', note: '5 pieces' },
    { what: 'Notes right: singing louder than the piano', before: '36% / 45%', after: '69% / 80%', note: '3 pieces, singing 6 dB louder' },
    { what: 'Notes right: singing, drums and a bass guitar', before: '30% / 49%', after: '72% / 83%', note: '5 pieces' },
    { what: 'Notes right: full band', before: '23% / 37%', after: '53% / 59%', note: '3 pieces. Guitars and synths stay in, so the gain is smaller' },
    { what: 'Notes right: solo piano, no singing', before: '85% / 99%', after: '85% / 99%', note: 'Removing nothing costs nothing' },
    { what: 'Wrong notes at the singer’s pitch', before: '1.1 / 0.6 per s', after: '0.01 / 0.03 per s', note: 'Singing as loud as the piano' },
    { what: 'Time per minute of song', before: '8 s / 47 s', after: '≈ 1.1 / ≈ 1.8 min', note: 'Separation ≈ 1 min per minute with 3 threads' },
    { what: 'Peak memory of the browser tab', before: '0.4 / 1.0 GB', after: '≈ 2 GB', note: 'The piano model runs after the separation, never at the same time' },
  ] as CompareRow[],
  notes: [
    'Opt-in: Import → Piano solo → tick “Remove singing and drums” (also on the Record tab). Works with every piano model; Fast and Normal were not measured on these mixes yet.',
    'Guitars, synths, strings and other keyboards stay in with the piano: the separation can’t tell them apart. It works best when the piano is the main instrument besides the singer. Separated audio isn’t perfect: some piano notes can be lost or blurred, and loud singing can leave a few traces.',
    'These test mixes are clean concert piano with singing and other parts added on top, so they favor the separation. In real pop songs the piano is blended with other instruments and effects, so expect fewer notes right than this table shows. On 5 real songs with singing it cut the notes at the singer’s pitch from 15% to about 1%, but 3 of those songs had little or no piano: there it turned synths and guitars into notes instead (the High accuracy model found almost nothing on 2 of them and says so).',
    'The “Separate vocals & drums” option under Full song does something else: it turns the singing into the right hand’s melody.',
  ],
};

/** The same (final) app with and without separation, "Full song" preset. */
export const SEPARATION_EFFECT: CompareRow[] = [
  { what: 'Easy right hand plays the singer’s note', before: '24%', after: '50%', note: '5 sung songs; best possible 62%' },
  { what: 'Medium right hand plays the singer’s note', before: '22%', after: '53%' },
  { what: 'Independent check (pYIN pitch tracker), Easy', before: '37%', after: '70%', note: 'clearly sung moments only' },
  { what: 'Easy left hand on the bass note', before: '62%', after: '68%', note: '6 band songs' },
  { what: 'Hard left hand’s lowest note on the bass note', before: '67%', after: '79%', note: '6 band songs' },
  { what: 'Drum hits mistaken for low notes (full transcription)', before: '15/min', after: '13/min', note: 'About the same: up on 3 songs, down on 3' },
  { what: 'Time per minute of audio', before: '7 s', after: '≈ 1 min' },
  { what: 'Peak memory of the browser tab', before: '0.4–0.6 GB', after: '1.9–2.2 GB' },
];

export const PLAYABILITY: CompareRow[] = [
  { what: 'Medium: moments where one hand must stretch more than an octave', before: '4–10%', after: '0%', note: 'Widest stretch per piece 21–41 → 12 semitones. Out-of-reach notes move to the other hand or the least important are dropped.' },
  { what: 'Hard: stretches wider than 14 semitones, solo piano (left hand)', before: '12.5%', after: '7.7%', note: 'Hard keeps every note and only moves notes to the other hand when it is free, so some stretches remain.' },
  { what: 'Hard: the same, band songs (left / right hand)', before: '15% / 6%', after: '12% / 10%', note: 'The right hand now also carries the sung melody on top, so it has more to reach.' },
  { what: 'Long notes chopped into quick repeats of the same key (Hard, band songs)', before: '20%', after: '16%', note: 'Share of notes that restart the same key right after it ends. Many of these are real repeated notes.' },
  { what: 'The same, solo piano / Medium band songs', before: '14% / 11%', after: '13% / 11%', note: 'About unchanged.' },
];

export const SPEED_ROWS: CompareRow[] = [
  { what: 'Full song, total time per minute of audio', before: '7 s', after: '≈ 1 min', note: '6 band songs: 0.11–0.12× / 0.9–1.07× the song’s length' },
  { what: '…of which separating vocals & drums', before: 'n/a', after: '≈ 48 s', note: '3 processor threads (the app page is cross-origin isolated)' },
  { what: 'With one thread only (browsers without cross-origin isolation)', before: '7 s', after: '≈ 2 min 15 s', note: 'Measured on a 1.5-minute song. Safari runs single-threaded: it does not support the isolation the app uses.' },
  { what: 'Piano solo, Normal / Fast piano model, per minute of audio', before: '≈ 6 s / ≈ 3 s', after: 'n/a', note: '3 threads, 6 MAESTRO recordings (Normal 5.4–6.0 s, Fast 2.7–3.0 s); ≈ 15 s / ≈ 7 s single-threaded. Peak tab memory about 0.5 GB; 6.1 / 2.6 MB model downloaded once' },
  { what: 'Piano solo, High accuracy piano model, per minute of audio', before: '≈ 38 s', after: 'n/a', note: '3 threads, 11 piano recordings (36–41 s); ≈ 97 s single-threaded. Peak tab memory 0.8–0.9 GB; 41 MB model downloaded once' },
  { what: 'Sensitive (basic model), per minute of audio', before: '7 s', after: 'n/a', note: 'no separation' },
  { what: 'Full song + piano model, extra time per minute of audio', before: 'n/a', after: '≈ 40–60 s', note: '3 threads, band track; longer single-threaded. Runs after separation, so the peak memory stays separation’s' },
  { what: 'Peak memory of the browser tab', before: '0.4–0.9 GB', after: '1.9–2.2 GB', note: 'Separation is off by default on phones and skipped for recordings over 10 minutes (20 minutes on devices with 8 GB or more)' },
  { what: 'Full song with the band model, Splitter Fast: separation per minute of audio', before: 'n/a', after: '≈ 3–5 s', note: '3 threads, 5 songs with a singer (SCNet, Best quality: 34–37 s); 8.5 s single-threaded on a 1-minute clip. Peak tab memory 0.6–0.8 GB; 52 MB model downloaded once' },
];

export const SYNTHETIC_BENCHMARK =
  'Pieces with known notes, played through the app’s own sampled grand piano with hall reverb and transcribed in the browser on every test run: Bach’s Prelude in C (BWV 846) 94% and a chord & melody study 88% notes right, average timing error 8–12 ms (on the real concert recordings above, the median is under 5 ms). These are best-case conditions. Real recordings score lower, as shown above.';

export type Rating = 1 | 2 | 3 | 4 | 5;

export interface Expectation {
  kind: string;
  examples: string;
  rating: Rating;
  /** true once backed by a measurement on real recordings; false = informed estimate */
  measured: boolean;
  summary: string;
  tips: string;
}

export const EXPECTATIONS: Expectation[] = [
  {
    kind: 'MIDI files',
    examples: 'Any .mid / .midi file',
    rating: 5,
    measured: true,
    summary: 'Exact. Notes, velocities, sustain pedal and tempo are read directly from the file. Nothing is guessed.',
    tips: 'If you can find a MIDI of the piece, import it instead of audio.',
  },
  {
    kind: 'Clean solo piano',
    examples: 'Studio or close-miked piano, steady tempo',
    rating: 4,
    measured: true,
    summary: '98–99% of notes right on clear pieces (Bach, Mozart, Debussy) with “Piano solo” and the Normal piano model, with precise timing, note lengths and loudness. These are concert grands recorded well; home recordings score lower.',
    tips: 'Use “Piano solo” (Normal is the default). High accuracy gets 99% on these three pieces but takes about 6 times as long. Blend in the original recording to spot mistakes, then fix them in Edit mode.',
  },
  {
    kind: 'Virtuoso or heavily pedalled piano',
    examples: 'Chopin, Liszt, Debussy, concert-hall recordings',
    rating: 4,
    measured: true,
    summary: '90–94% of notes right on concert performances with “Piano solo” and the Normal piano model (the basic model: 62–75%). The notes it misses are mostly in fast, soft runs and the very top and bottom of the keyboard.',
    tips: 'Use “Piano solo”. For the hardest pieces pick the High accuracy piano model (Liszt 90% → 94%, Nocturne 94% → 97%), which takes a few minutes per piece.',
  },
  {
    kind: 'Jazz piano',
    examples: 'Solo jazz piano, covers, ballads',
    rating: 3,
    measured: true,
    summary: 'Chords and melody come through; swing rhythm, dense voicings and which hand plays what are the hardest parts (one recording, compared with a second AI model: 56–63% agreement).',
    tips: 'Use “Piano solo” (we have no answer key for jazz, so we can’t say how much the piano models help here), set the tempo manually if the beat grid looks off, and check the hand split in Edit mode.',
  },
  {
    kind: 'Songs with a singer, band and drums',
    examples: 'Anime openings, pop, rock, game soundtracks',
    rating: 3,
    measured: true,
    summary: 'With “Separate vocals & drums” the Easy right hand plays the singer’s tune about half of the sung time (best possible ≈ 62%). With the older Full song method the bass line was right about 70% of the time. The band model (the default) gets more of the accompaniment right, but it is still a sketch.',
    tips: 'Use “Full song” and keep “Separate vocals & drums” on (it takes about a minute per minute of audio). Expect to edit.',
  },
  {
    kind: 'Instrumental band music',
    examples: 'Soundtracks, instrumentals, game music',
    rating: 2,
    measured: true,
    summary: 'On 19 band songs made from MIDI, the band model gets 65% of the notes right (older method: 43%). On our real instrumental track the older method’s right hand matched the lead tune about 40% of the time (an estimate; not yet measured with the band model). Busy arrangements become a simplified sketch.',
    tips: 'Use “Full song”. Check the right hand against the recording and move notes where it picked the wrong instrument.',
  },
];

export const LIMITATIONS: { title: string; body: string }[] = [
  { title: 'Rap and spoken parts', body: 'Rap has no steady pitch, so there is no tune to follow. The right hand may play scattered notes there, or switch to the instruments’ tune where the app recognizes the section as spoken.' },
  { title: 'Backing vocals and harmonies', body: 'When several voices sing at once, or an instrument doubles the voice, the right hand can follow the wrong one. The worst song in our tests (a dense, loud mix) reached 34% against a best possible 56%.' },
  { title: 'Fast passages', body: 'Quick runs lose more notes than slow music (57% found vs 78%). “Sensitive” helps (68%) at the cost of a few more wrong notes. On solo piano, the piano models find most of them: Fast 84%, Normal 89%, High accuracy 94% (on the five pieces they were not trained on).' },
  { title: 'Very high and very low notes', body: 'The top octave is found less often (39%; 52% with “Sensitive”) and the lowest notes below C2 are mostly missed. On solo piano the piano models find many more: top octave Normal 78%, High accuracy 88%; lowest notes 60% and 78%. On band songs, drum hits are sometimes written as low notes.' },
  { title: 'Note lengths and the pedal', body: 'Start times are precise, end times are not: the sustain pedal isn’t detected and only 15–45% of notes end at the right moment. Playback sounds right because note lengths include the ringing. MIDI imports keep their pedal. On solo piano, the piano models hear where most notes stop ringing (Normal 64–89% right, High accuracy 74–94%), and show each note as long as its key is held, with the pedal they hear in the recording.' },
  { title: 'Left / right hand', body: 'Hands are assigned by rules (pitch gaps and reach), not by watching a pianist. Medium never asks one hand to stretch more than an octave; Hard keeps every note, so a few wide stretches remain.' },
  { title: 'Octaves and overtones', body: 'A loud low note contains its own octave above. We filter these “ghost” notes, but real doubled octaves played softly can be removed by mistake, and vice versa.' },
  { title: 'Long songs and phones', body: 'Separating vocals & drums needs about 2 GB of memory and roughly a minute per minute of audio, so it is off by default on phones and skipped for recordings over 10 minutes (20 on devices with 8 GB or more); the right hand then does not follow the singer. For “Full song” with the band model, phones use the Fast splitter instead (about 0.7 GB and a few seconds per minute; a computer can choose it too): it separates only the singing, and the right hand follows the singer a little less often than with Best quality (43% vs 49% of sung moments on our five test songs). On phones the notes are detected on the processor (WebAssembly), not the graphics chip, to stay within the phone’s memory.' },
];

export const METHOD_NOTES: string[] = [
  'Every number comes from the real app running in a browser (Chromium, WebAssembly, no GPU) on the complete recordings (not excerpts) with the preset the import page suggests. “Before” is the earlier version measured the same way on the same recordings.',
  'Notes right (F1): a note counts when its pitch is exact and it starts within 50 ms of the real one, the standard measure in music-transcription research. F1 combines how many real notes were found with how many written notes were real.',
  '“Follows the singer / the tune”: 100 times a second we compare the highest right-hand note with the reference pitch and count a match when the note name is the same in any octave (the moments the right hand is silent count as misses).',
  'Only the MAESTRO piano pieces have an exact answer key. Everything else is compared with AI-made references: a piano-specialist transcriber, and pitch tracking of vocal, bass and lead tracks separated with Demucs. They are second opinions, not the truth, and we say so wherever they are used.',
  'Some settings were tuned on the same recordings (the piano presets on five MAESTRO pieces, the melody on the five songs, the instruments’ tune line and the drum, chopped-note and hand-reach rules on the instrumental track and the piano recordings), which flatters those numbers a little; the held-out Liszt étude, the other piano recordings’ note scores and the independent pYIN check are the fairer tests.',
  'The Fast and Normal piano models were trained by us on MAESTRO’s training recordings only (never the five answer-key pieces), so the same rule applies to them.',
  'The High accuracy piano model was measured the same way (the app in the browser, whole recordings, one at a time). Its model was trained on MAESTRO’s training recordings, so only the five answer-key pieces from MAESTRO’s test set count in its averages; the Ballade, a training recording, is shown but flagged. On recordings without an answer key we can only compare it with its own original Python version, which checks the browser version, not accuracy.',
  'Times come from a shared 4-core virtual machine; your device may be faster or slower.',
];

export interface Dataset {
  name: string;
  use: string;
  license: string;
  url?: string;
}

/** Matches the "Used to measure accuracy" group on the Credits page (src/lib/credits.ts). */
export const DATASETS: Dataset[] = [
  { name: 'MAESTRO v3 (Google Magenta)', use: '6 concert performances with the exact keys pressed, the answer key for solo piano; its training recordings taught our Fast and Normal piano models', license: 'CC BY-NC-SA 4.0', url: 'https://magenta.tensorflow.org/datasets/maestro' },
  { name: 'Musopen', use: 'Solo piano recording 4 (a public-domain recording)', license: 'Public domain (CC0)', url: 'https://musopen.org' },
  { name: 'High-resolution Piano Transcription (ByteDance)', use: 'Original Python version of the High accuracy piano model (and the teacher of Fast and Normal): second opinion for piano recordings without an answer key, and the check that the browser version gives the same notes', license: 'MIT (inference code); CC BY 4.0 (weights)', url: 'https://github.com/qiuqiangkong/piano_transcription_inference' },
  { name: 'Demucs (Meta AI)', use: 'Separated vocal, bass, drum and lead tracks for the references (not used by the app)', license: 'MIT (code); weights for research use', url: 'https://github.com/facebookresearch/demucs' },
  { name: 'CREPE / torchcrepe', use: 'Pitch of the singer and the bass on those tracks', license: 'MIT', url: 'https://github.com/maxrmorrison/torchcrepe' },
  { name: 'librosa (pYIN) & mir_eval', use: 'Independent second pitch tracker; standard accuracy metrics', license: 'ISC; MIT', url: 'https://github.com/mir-evaluation/mir_eval' },
  { name: 'Slakh2100', use: '19 band songs made from MIDI with every note known, the answer key for the band model (never trained on; other Slakh songs trained it)', license: 'CC BY 4.0', url: 'https://github.com/ethman/slakh-utils' },
  { name: 'Gangqinpu', use: '503 played piano songs with their written scores, the answer key for bars, time signatures and pickups (never trained on)', license: 'CC BY-NC-SA 4.0', url: 'https://huggingface.co/datasets/Wayne42/gangqinpu' },
  { name: 'GuitarSet & Guitar-TECHS', use: 'Recorded guitar with string and fret answer keys, to score the guitar models', license: 'CC BY 4.0', url: 'https://guitarset.weebly.com' },
  { name: 'Test songs and recordings', use: '5 songs with a singer, 1 instrumental soundtrack track, 4 piano recordings, used privately for measuring only and never copied into the app or shared', license: 'Copyrighted (not distributed)' },
];

/** notes right / rhythm right (0..1) of one reader on one test set; null: not measured */
export type ReaderScore = { notes: number; rhythm: number } | null;

/**
 * The two sheet-music readers (src/lib/omr/readers.ts), measured 2026-11-13 in headless Chromium.
 *  - Quick reader (Sheet Music Transformer, Camera-GrandStaff checkpoint, 8-bit weights; src/lib/omr): the
 *    shipped pipeline the way the import job runs it, after the review fixes (public/models/omr/README.md).
 *  - Accurate reader (homr 0.7.1 ported to TypeScript, src/lib/omr/homr): the production build with the
 *    shipped models (tests/e2e/homr-prod.mjs; public/models/homr/README.md), on the same 16 new pieces
 *    (page images and simulated photos with corners, 15 of 16 pieces perfect, the ledger-line piece 0.843)
 *    and on the Mutopia pages.
 * Rows use pages neither reader was tuned on: 16 new pieces generated in code (keys, meters and textures the
 * tuning pages lack, engraved with Verovio) and 6 public-domain Mutopia pages. Every photo is SIMULATED
 * (tilt, shadow, blur, JPEG noise added to the page image). Notes / rhythm: see `metric`.
 */
export const SHEET_READER = {
  intro:
    'Printed music in a PDF or a photo is read on your device by one of two readers. The Accurate reader (based on homr; the default on computers) got nearly every note and rhythm right on clear printed pages, and it is a 66 MB download that takes about 30–75 seconds per page on a computer. The Quick reader (the Sheet Music Transformer; Beta, the default on phones) is a smaller 24 MB download and needs less memory, but it makes more mistakes, most of all in rhythm. You choose the reader on the Import page. All photo numbers below come from simulated phone photos; real phone photos have not been measured yet.',
  rows: [
    { what: 'Clean printed pages', note: '16 new test pieces in many keys and time signatures, exact answer key (Quick reader on the vector PDFs: 88% / 81%)', accurate: { notes: 0.989, rhythm: 0.989 }, quick: { notes: 0.873, rhythm: 0.78 } },
    { what: 'Real printed scores', note: '6 public-domain pages (Mutopia Project: études, Bach chorales)', accurate: { notes: 0.984, rhythm: 0.973 }, quick: { notes: 0.798, rhythm: 0.588 } },
    { what: 'Simulated phone photos, corners set', note: 'the 16 pieces with tilt, shadow, blur and JPEG noise added', accurate: { notes: 0.989, rhythm: 0.989 }, quick: { notes: 0.869, rhythm: 0.768 } },
    { what: 'Simulated photos of real scores', note: 'the 6 Mutopia pages (Quick reader: corners set; Accurate reader: the whole photo, it finds the page itself)', accurate: { notes: 0.987, rhythm: 0.977 }, quick: { notes: 0.756, rhythm: 0.549 } },
    { what: 'Simulated phone photos, corners not adjusted', note: 'automatic corners; for the Quick reader one of 16 found no music', accurate: null, quick: { notes: 0.763, rhythm: 0.679 } },
    { what: 'Curved page, blur or dim light (simulated)', note: 'even with the corners set exactly', accurate: null, quick: { notes: 0.318, rhythm: 0.185 } },
  ] as { what: string; note: string; accurate: ReaderScore; quick: ReaderScore }[],
  metric:
    '“Notes right” counts notes found with the right pitch in the right order (missed and extra notes both count against it); a note still counts when it comes at the wrong time. “Rhythm right” also needs the time since the previous note to be right. Rows marked “not measured” have not been tested with that reader yet. On the 12 pages the Quick reader was tuned on it scored 93% / 84% (the Accurate reader: 100% / 100%); those are left out above because they flatter it.',
  speed:
    'Accurate reader: 32–73 seconds per page on a computer in our tests (on a shared test machine, so these are upper bounds); on an iPhone 17 Pro one page took about 35 seconds (one test, December 2026); older phones will be slower. It needs about 1 GB of extra memory while it reads, which is close to what iPhone Safari allows one tab, so on phones with less memory it may not work (if the page reloads, use the Quick reader). Quick reader: 20–35 seconds per page on a computer, about 50 seconds on a phone (estimated), and 0.5–1 GB of memory. The Quick reader has not been measured on a real phone yet; a phone reads up to 3 pages at a time. Each reader is downloaded once, the first time it is used.',
  limits: [
    { title: 'Printed music only', body: 'Both readers were measured on printed piano music and songs written on two staves. The Quick reader is made for two-stave piano music: a vocal line, more than two staves, or band and orchestra scores come out wrong.' },
    { title: 'Lay the page flat', body: 'A curved page, a blurry or dim photo comes out mostly wrong with the Quick reader, even with the corners set (not yet measured for the Accurate reader). Lay the page flat, light it evenly and hold the phone straight above it.' },
    { title: 'Rhythm is the Quick reader’s weak spot', body: 'It sometimes reads a note twice or gets a length wrong. A bar with too many beats is made longer so no note is lost; the notes after it then come a little later than on your page. The Accurate reader got the rhythm right on 97–99% of the notes in our tests.' },
    { title: 'Very high or very low notes', body: 'Notes with many ledger lines above or below the staff (or under an 8va sign) are the hardest part for both readers: on our ledger-line test piece the Accurate reader got 84% of the notes right, the Quick reader 55–73%. Some are missed or put in the wrong octave.' },
    { title: 'One key (Quick reader)', body: 'The key used most is kept for the whole piece; a key change partway through is not followed. If the key signature is misread, every sharp or flat note is a semitone off. The app warns when lines disagree.' },
    { title: 'No handwriting, no text', body: 'Hand-written music is not supported. Lyrics, chord symbols, fingering, dynamics and titles are not read. A tempo mark at the top of the page (“♩ = 72” or a word like “Andante”) is read, so the song starts at that speed.' },
    { title: 'Check every song', body: 'Even the Accurate reader can misread a page it was not tested on: a wrong rhythm, a missing sharp or flat or a note in the wrong hand. Compare with your page and fix notes in Edit mode.' },
  ],
} as const;

/** "99% / 98%" (notes / rhythm) or "not measured". */
export const readerScoreText = (s: ReaderScore): string => (s ? `${scorePct(s.notes)} / ${scorePct(s.rhythm)}` : 'not measured');
/** 0.873 → "87%"; just under 1 keeps a decimal (0.998 → "99.8%", not a misleading "100%") */
const scorePct = (x: number): string => (x < 1 && x >= 0.995 ? `${(Math.floor(x * 1000) / 10).toFixed(1)}%` : `${Math.round(x * 100)}%`);
