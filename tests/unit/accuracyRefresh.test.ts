import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCURACY_UPDATED, BAND_MODEL_EFFECT, BARS_FROM_NOTES, DATASETS, GUITAR_EFFECT, SEPARATION_EFFECT, SONG_SUMMARY, TEST_DATES } from '../../src/lib/accuracyStats';
import { CREDITS } from '../../src/lib/credits';
import { BAND_CONSTRAINED_MAX_SECONDS } from '../../src/lib/pianoSpecialist/models';

const root = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

describe('Accuracy page refresh (2026-12-08)', () => {
  it('shows real test dates, oldest first, none after the page date', () => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    expect(ACCURACY_UPDATED).toMatch(iso);
    const firsts = TEST_DATES.map((t) => t.date.split(' to ')[0]);
    const lasts = TEST_DATES.map((t) => t.date.split(' to ').pop()!);
    for (const d of [...firsts, ...lasts]) expect(d).toMatch(iso);
    expect([...firsts].sort()).toEqual(firsts);
    expect(lasts.every((d) => d <= ACCURACY_UPDATED)).toBe(true);
    // the round-2 songs are dated as measured, not as the page's date
    expect(TEST_DATES[0]).toMatchObject({ date: '2026-11-11' });
    expect(TEST_DATES[0].what).toContain('older Full song method');
    expect(read('src/pages/Accuracy.tsx')).not.toContain('Last updated {ACCURACY_UPDATED}');
  });

  it('band model figures match the Import page and the model notes', () => {
    const [notes] = BAND_MODEL_EFFECT.rows;
    expect([notes.before, notes.after]).toEqual(['43%', '65%']);
    // the Import page's checkbox says the same
    expect(read('src/components/import/PianoModelOption.tsx')).toContain('Gets about 65% of notes right on our band test songs (older method: about 43%)');
    // models.ts: band 0.654, Basic Pitch Full song 0.426, with the blend 0.480, Normal 0.501
    const models = read('src/lib/pianoSpecialist/models.ts');
    for (const x of ['0.654', '0.426', '0.480', '0.501']) expect(models).toContain(x);
    expect(notes.note).toContain('48%');
    expect(notes.note).toContain('50%');
    // the phone limit the notes mention
    expect(BAND_MODEL_EFFECT.notes.join(' ')).toContain(`over ${BAND_CONSTRAINED_MAX_SECONDS / 60} minutes`);
    // the sung-song recheck with the band model is said where the old numbers are
    expect(SONG_SUMMARY.notes.join(' ')).toContain('49%');
    expect(SEPARATION_EFFECT.length).toBeGreaterThan(0);
  });

  it('bars and guitar figures come from the model notes', () => {
    const barnet = read('public/models/barnet/README.md');
    expect(barnet).toContain('F = 0.77');
    expect(barnet).toContain('0.50');
    expect(barnet).toContain('F = 0.58');
    expect(BARS_FROM_NOTES.rows.map((r) => r.after)).toEqual(['77%', '81%', '86%', '58%', '87%']);
    const doc = read('docs/TRANSCRIPTION.md');
    for (const x of ['0.753', '0.428', 'in tune 0.851 → 0.851', 'in tune 0.884 → 0.884', '12–13 s with 3', '16–18 s with 3']) expect(doc).toContain(x);
    expect(GUITAR_EFFECT.rows.map((r) => r.after)).toEqual(['88%', '89%', '75%', '43%', '16–18 s']);
  });

  it('lists the new answer keys on the Accuracy page and the Credits page', () => {
    const testing = CREDITS.find((g) => g.id === 'testing')!;
    for (const name of ['Slakh2100', 'Gangqinpu', 'GuitarSet']) {
      expect(DATASETS.some((d) => d.name.includes(name)), name).toBe(true);
      expect(testing.items.some((i) => i.name.includes(name)), name).toBe(true);
    }
  });
});
