/// <reference lib="webworker" />
/** measureExpression (expression.ts) off the page's thread, for tabs made before it existed (hear.ts). */
import { measureExpression, type HeardNote } from './expression';

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (e: MessageEvent<{ audio: Float32Array; notes: HeardNote[] }>) => {
  const { audio, notes } = e.data;
  let how = measureExpression(audio, notes);
  // a guitar tuned a little off: its notes' usual distance from the fret is the tuning, not a bend
  const mids = how.map((h) => (h.cents ? [...h.cents].sort((a, b) => a - b)[h.cents.length >> 1] : 0)).sort((a, b) => a - b);
  const off = mids.length ? mids[mids.length >> 1] : 0;
  if (Math.abs(off) >= 10 && Math.abs(off) <= 60) how = measureExpression(audio, notes, off);
  self.postMessage(how);
};
