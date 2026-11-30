import { describe, expect, it } from 'vitest';
import { newSyncState, syncStep, SYNC_EVERY, SYNC_SETTLE } from '../../src/lib/audio/originalSync';

/** Runs the sync every 25 ms (the player's tick) for `secs`, with the element's reading from `el(now)`. */
function run(secs: number, el: (now: number, songTime: number) => number, start = 0) {
  const s = newSyncState(start);
  const acts: { now: number; kind: string; v?: number }[] = [];
  for (let now = start; now < start + secs; now += 0.025) {
    const a = syncStep(s, now, now, el(now, now), false);
    if (a.kind === 'rate') acts.push({ now, kind: 'rate', v: a.factor });
    if (a.kind === 'seek') acts.push({ now, kind: 'seek', v: a.to });
  }
  return { s, acts };
}

describe('original recording sync', () => {
  it('leaves a recording in step alone, even with jittery coarse readings (no seeks, at most a few tiny speed changes)', () => {
    // Safari-like: currentTime in 50 ms steps plus ±20 ms of jitter
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const { acts } = run(60, (now) => Math.floor(now / 0.05) * 0.05 + rnd() * 0.02);
    expect(acts.some((a) => a.kind === 'seek')).toBe(false);
    expect(acts.length).toBeLessThanOrEqual(6);
    for (const a of acts) expect(Math.abs(1 - a.v!)).toBeLessThanOrEqual(0.005 + 1e-9);
    // exactly in step: nothing at all
    expect(run(60, (now) => now).acts).toEqual([]);
  });

  it('the old rule (seek when 80 ms off) would have seeked over and over on the same readings', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    let seeks = 0;
    for (let now = 0; now < 60; now += 0.025) if (Math.abs(Math.floor(now / 0.25) * 0.25 + rnd() * 0.03 - now) > 0.08) seeks++;
    expect(seeks).toBeGreaterThan(100);
    // the new rule on the same 250 ms-step readings: at most a gentle rate nudge, never a seek
    seed = 7;
    const { acts } = run(60, (now) => Math.floor(now / 0.25) * 0.25 + rnd() * 0.03);
    expect(acts.some((a) => a.kind === 'seek')).toBe(false);
  });

  it('closes a small drift by a small speed change, then goes back to normal speed', () => {
    let off = 0.12;
    let rate = 1;
    let last = 0;
    const s = newSyncState(0);
    const rates: number[] = [];
    for (let now = 0; now < 40; now += 0.025) {
      off -= (now - last) * (1 - rate); // a slower element falls back
      last = now;
      const a = syncStep(s, now, now, now + off, false);
      if (a.kind === 'seek') throw new Error('no seek for a small drift');
      if (a.kind === 'rate') {
        rate = a.factor;
        rates.push(a.factor);
      }
    }
    expect(Math.min(...rates)).toBeGreaterThanOrEqual(0.98);
    expect(rates[0]).toBeLessThan(1);
    expect(rates[rates.length - 1]).toBe(1);
    expect(Math.abs(off)).toBeLessThan(0.04);
  });

  it('seeks when far off, but not before the element has settled, and not twice in a row', () => {
    const { acts } = run(10, () => 0); // the element is stuck at 0
    const seeks = acts.filter((a) => a.kind === 'seek');
    expect(seeks.length).toBeGreaterThan(0);
    expect(seeks[0].now).toBeGreaterThanOrEqual(SYNC_SETTLE + 2 * SYNC_EVERY - 1e-9);
    for (let i = 1; i < seeks.length; i++) expect(seeks[i].now - seeks[i - 1].now).toBeGreaterThanOrEqual(SYNC_SETTLE);
  });

  it('does nothing while the element is seeking or not ready', () => {
    const s = newSyncState(0);
    for (let now = 0; now < 5; now += 0.025) expect(syncStep(s, now, now, 0, true).kind).toBe('none');
  });
});
