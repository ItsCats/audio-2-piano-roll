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
    const [tune, bass, singer, bars] = BAND_MODEL_EFFECT.rows;
    expect([tune.before, tune.after]).toEqual(['68%', '75%']);
    expect([bass.before, bass.after]).toEqual(['71%', '73%']);
    expect([singer.before, singer.after]).toEqual(['44%', '58%']);
    expect([bars.before, bars.after]).toEqual(['62%', '72%']);
    // the Import page's checkbox says the same
    expect(read('src/components/import/PianoModelOption.tsx')).toContain('its right hand plays 75% of the tune notes (before: 68%), and Easy follows the singer 58% of the time (before: 44%)');
    // the model notes and the docs hold the measurements behind them
    const readme = read('public/models/c1/README.md');
    for (const x of ['0.691 / 0.803', '0.692 / 0.757', '0.573 / 0.580', '0.660 / 0.778']) expect(readme).toContain(x);
    const doc = read('docs/TRANSCRIPTION.md');
    for (const x of ['tune 0.677 → 0.750', 'bass 0.709 → 0.726', 'Easy plays the singer 0.444 → 0.576', 'downbeat F 0.615 → 0.719']) expect(doc).toContain(x);
    // no placeholders left, and no model identifiers or test-song titles on the page
    const page = JSON.stringify(BAND_MODEL_EFFECT);
    expect(page).not.toMatch(/@@|C1|onnx|Track000/);
    // the phone limit the notes mention
    expect(BAND_MODEL_EFFECT.notes.join(' ')).toContain(`over ${BAND_CONSTRAINED_MAX_SECONDS / 60} minutes`);
    // the sung-song recheck with the band model is said where the old numbers are
    expect(SONG_SUMMARY.notes.join(' ')).toContain('49%');
    expect(SEPARATION_EFFECT.length).toBeGreaterThan(0);
  });

  it('bars and guitar figures come from the model notes', () => {
    const barnet = read('public/models/barnet/README.md');
    for (const row of ['| Bar lines within 70 ms (F) | 0.52 | 0.62 | **0.77** |', '| Time signature exactly right | 74% | 81% | **84%** |', '| Pickup right | 68% | 86% | **86%** |']) expect(barnet).toContain(row);
    expect(BARS_FROM_NOTES.rows.slice(0, 3).map((r) => r.before)).toEqual(['52%', '74%', '68%']);
    expect(read('docs/TRANSCRIPTION.md')).toContain('84 % to 92 %');
    expect(barnet).toContain('F = 0.58');
    expect(BARS_FROM_NOTES.rows.map((r) => r.after)).toEqual(['77%', '84%', '86%', '58%', '92%']);
    const doc = read('docs/TRANSCRIPTION.md');
    for (const x of ['0.753', '0.403 → 0.450', 'in tune 0.851 → 0.851', 'in tune 0.884 → 0.884', '12–13 s with 3', '16–18 s with 3']) expect(doc).toContain(x);
    expect(GUITAR_EFFECT.rows.map((r) => r.after)).toEqual(['88%', '89%', '75%', '45%', '16–18 s']);
  });

  it('lists the new answer keys on the Accuracy page and the Credits page', () => {
    const testing = CREDITS.find((g) => g.id === 'testing')!;
    for (const name of ['Slakh2100', 'Gangqinpu', 'GuitarSet']) {
      expect(DATASETS.some((d) => d.name.includes(name)), name).toBe(true);
      expect(testing.items.some((i) => i.name.includes(name)), name).toBe(true);
    }
  });
});
