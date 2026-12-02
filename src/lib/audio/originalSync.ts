/**
 * Keeping the original recording (an <audio> element) in step with the player's clock, gently.
 *
 * A media element's currentTime is coarse and jittery (Safari reports it in steps, and a busy main
 * thread reads it late), so seeking whenever it looks a little off made the recording skip and cut out
 * over and over. Instead: the drift is measured a few times a second and smoothed (the median of the
 * last readings); a small drift is closed by playing the recording up to 2 % faster or slower for a
 * moment (pitch kept); only a large one (a stall, a hidden tab) seeks, and never twice in a row
 * within a moment, nor right after a start or a seek while the element settles.
 */

/** how often the drift is read (ms of the audio clock) */
export const SYNC_EVERY = 0.2;
/** readings kept for the median */
export const SYNC_WINDOW = 5;
/** a drift above this (s) starts a catch-up ... */
export const SYNC_START = 0.05;
/** ... which goes on until the drift is below this (s): normal speed again (the gap keeps jittery readings from toggling it) */
export const SYNC_OK = 0.02;
/** above this (s) it seeks */
export const SYNC_SEEK = 0.35;
/** no correction this long (s) after a start or a seek */
export const SYNC_SETTLE = 1.0;
/** the largest speed change used to catch up (2 %: not heard, pitch is kept) */
export const SYNC_MAX_NUDGE = 0.02;

export interface SyncState {
  /** clock time (s) of the last reading */
  lastRead: number;
  /** clock time (s) before which nothing is corrected (after a start or a seek) */
  settleUntil: number;
  drifts: number[];
  /** the speed factor in use now (1 = in step) */
  nudge: number;
}

export const newSyncState = (now: number): SyncState => ({ lastRead: -Infinity, settleUntil: now + SYNC_SETTLE, drifts: [], nudge: 1 });

export type SyncAction = { kind: 'none' } | { kind: 'rate'; factor: number } | { kind: 'seek'; to: number };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * One step of the sync. `now`: the audio clock (s); `songTime`: where the player is (s); `elTime`: the
 * element's currentTime (s); `busy`: the element is seeking or not ready (no reading). Mutates `s`.
 */
export function syncStep(s: SyncState, now: number, songTime: number, elTime: number, busy: boolean): SyncAction {
  if (busy || now < s.settleUntil || now - s.lastRead < SYNC_EVERY) return { kind: 'none' };
  s.lastRead = now;
  s.drifts.push(elTime - songTime);
  if (s.drifts.length > SYNC_WINDOW) s.drifts.shift();
  if (s.drifts.length < 3) return { kind: 'none' };
  const d = median(s.drifts);
  if (Math.abs(d) > SYNC_SEEK) {
    s.drifts = [];
    s.settleUntil = now + SYNC_SETTLE;
    s.nudge = 1;
    return { kind: 'seek', to: Math.max(0, songTime) };
  }
  // ahead (d > 0): a little slower; behind: a little faster. In 0.5 % steps, so the rate changes rarely.
  let factor = 1;
  if (Math.abs(d) > (s.nudge === 1 ? SYNC_START : SYNC_OK)) {
    // close a drift of d seconds in about 10 s
    const raw = Math.max(-SYNC_MAX_NUDGE, Math.min(SYNC_MAX_NUDGE, d * 0.1));
    const step = Math.round(raw / 0.005) * 0.005 || Math.sign(d) * 0.005;
    factor = Math.round((1 - step) * 1000) / 1000;
  }
  if (factor === s.nudge) return { kind: 'none' };
  s.nudge = factor;
  return { kind: 'rate', factor };
}
