import { describe, expect, it } from 'vitest';
import { AT_A_GLANCE, EXPECTATIONS, LIMITATIONS, MAESTRO_ROWS, PIANO_MODEL_SCORES, readerScoreText, SHEET_READER, SONG_ROWS, SPECIALIST, SPECIALIST_ROWS } from '../../src/lib/accuracyStats';
import { SHEET_READER_INFO } from '../../src/lib/omr/readers';

const pct = (x: number) => Math.round(x * 100);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// The Accuracy page states some figures twice (per-row tables and headline cards). Keep them consistent.
describe('Accuracy page figures', () => {
  const test = PIANO_MODEL_SCORES.rows.filter((r) => !r.inTraining);
  const span = (xs: number[]) => `${Math.min(...xs)}–${Math.max(...xs)}%`;

  it('headline cards match the per-piece and per-song rows', () => {
    const [piano, mic, bass] = AT_A_GLANCE;
    const m = PIANO_MODEL_SCORES.mean.f1;
    expect(piano.value).toBe(`${pct(m.normal)}%`);
    expect(piano.sub).toContain(`${span(test.map((r) => pct(r.f1.normal)))} per piece`);
    expect(piano.sub).toContain(`Fast: ${pct(m.fast)}%, High accuracy: ${pct(m.high)}%`);
    expect(piano.sub).toContain(`basic model (Full song, Sensitive): ${pct(m.basic)}%`);
    expect(mic.value).toBe(`${pct(mean(SONG_ROWS.map((r) => r.easy)))}%`);
    expect(bass.value).toBe(`${pct(mean(SONG_ROWS.map((r) => r.bass)))}%`);
  });

  it('the piano-model averages leave out the training-data piece and match the rows', () => {
    expect(test).toHaveLength(5);
    expect(PIANO_MODEL_SCORES.rows.filter((r) => r.inTraining).map((r) => r.piece)).toEqual([expect.stringContaining('Ballade')]);
    for (const k of ['basic', 'fast', 'normal', 'high'] as const) {
      expect(PIANO_MODEL_SCORES.mean.f1[k]).toBeCloseTo(mean(test.map((r) => r.f1[k])), 2);
      expect(PIANO_MODEL_SCORES.mean.ends[k]).toBeCloseTo(mean(test.map((r) => r.ends[k])), 2);
    }
    // slower model, more notes right, on every piece
    for (const r of PIANO_MODEL_SCORES.rows) expect(r.f1.basic < r.f1.fast && r.f1.fast < r.f1.normal && r.f1.normal < r.f1.high, r.piece).toBe(true);
    // the same runs as the basic-model table and the High accuracy section
    for (const key of ['BWV 850', 'neige', 'K. 280', 'Op. 15', 'Waldesrauschen', 'Ballade']) {
      const row = PIANO_MODEL_SCORES.rows.find((x) => x.piece.includes(key))!;
      const basic = MAESTRO_ROWS.find((x) => x.piece.includes(key))!;
      const high = SPECIALIST_ROWS.find((x) => x.piece.includes(key))!;
      expect(row && basic && high, key).toBeTruthy();
      expect(pct(row.f1.basic)).toBe(pct(basic.f1));
      expect(row.f1.high).toBeCloseTo(high.f1, 2);
      expect(row.ends.high).toBeCloseTo(high.ends, 2);
    }
  });

  it('the High accuracy averages leave out the training-data piece and match the rows', () => {
    const t = SPECIALIST_ROWS.filter((r) => !r.inTraining);
    expect(t).toHaveLength(5);
    for (const k of ['f1', 'f1Fast', 'ends', 'endsFast', 'velR', 'velRFast'] as const) expect(SPECIALIST.mean[k]).toBeCloseTo(mean(t.map((r) => r[k])), 2);
    expect(PIANO_MODEL_SCORES.mean.f1.high).toBeCloseTo(SPECIALIST.mean.f1, 2);
  });

  it('the solo-piano expectations and limits quote the Normal model’s per-piece scores', () => {
    const normal = (re: RegExp) => PIANO_MODEL_SCORES.rows.filter((r) => re.test(r.piece)).map((r) => pct(r.f1.normal));
    const clean = EXPECTATIONS.find((x) => x.kind === 'Clean solo piano')!;
    expect(clean.summary).toContain(`${span(normal(/Bach|Debussy|Mozart/))} of notes right`);
    const hard = EXPECTATIONS.find((x) => x.kind === 'Virtuoso or heavily pedalled piano')!;
    expect(hard.summary).toContain(`${span(normal(/Chopin|Liszt/))} of notes right`);
    const basicHard = MAESTRO_ROWS.filter((r) => /Chopin|Liszt/.test(r.piece)).map((r) => pct(r.f1));
    expect(hard.summary).toContain(`(the basic model: ${span(basicHard)})`);
    const lengths = LIMITATIONS.find((l) => l.title.startsWith('Note lengths'))!.body;
    expect(lengths).toContain(`Normal ${span(test.map((r) => pct(r.ends.normal)))}`);
    expect(lengths).toContain(`High accuracy ${span(test.map((r) => pct(r.ends.high)))}`);
  });
});

describe('sheet-music reader numbers', () => {
  it('both readers on every row (or "not measured"), photos are labelled simulated, and the measure is explained', () => {
    for (const r of SHEET_READER.rows) {
      expect(r.quick, r.what).not.toBeNull();
      for (const s of [r.accurate, r.quick]) {
        expect(readerScoreText(s)).toMatch(/^(\d+(\.\d)?% \/ \d+(\.\d)?%|not measured)$/);
        if (s) expect(s.rhythm).toBeLessThanOrEqual(s.notes);
      }
      if (/photo/i.test(r.what)) expect(r.what).toMatch(/Simulated/);
    }
    // the reader choice's "about 98%" / "about 88%": the Accurate reader on real scores, the Quick reader on the clean vector PDFs
    expect(SHEET_READER.rows[0].note).toContain(`${SHEET_READER_INFO.quick.notesRight}% /`);
    expect(SHEET_READER.rows.find((r) => r.what === 'Real printed scores')!.accurate!.notes).toBeGreaterThanOrEqual(SHEET_READER_INFO.accurate.notesRight / 100);
    expect(readerScoreText(null)).toBe('not measured');
    expect(readerScoreText({ notes: 0.998, rhythm: 0.873 })).toBe('99.8% / 87%');
    expect(readerScoreText({ notes: 1, rhythm: 0.9949 })).toBe('100% / 99%');
    expect(SHEET_READER.intro).toMatch(/real phone photos have not been measured/);
    expect(SHEET_READER.metric).toMatch(/wrong time/);
    expect(SHEET_READER.limits.map((l) => l.title)).toEqual(expect.arrayContaining(['Lay the page flat', 'Very high or very low notes']));
  });
});
