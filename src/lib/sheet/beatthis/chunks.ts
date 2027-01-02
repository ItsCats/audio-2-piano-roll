/**
 * Long songs go through the beat model in windows, as in the original (inference.py split_piece and aggregate_prediction):
 * each window's outer 6 frames are not used, and where two windows overlap the earlier one counts. Windows of 30 s, as
 * it was trained: with 20 s it is a quarter faster and finds 1 in 100 bar lines less, with 10 s 9 in 100 less (30 recordings).
 */
export const WINDOW = 1500;
const BORDER = 6;

export interface Chunk {
  /** First frame of the window in the song (may be before it: filled with zeros). */
  start: number;
  /** Frames the model gets. */
  length: number;
}

export function planChunks(frames: number): Chunk[] {
  const step = WINDOW - 2 * BORDER;
  const starts: number[] = [];
  for (let s = -BORDER; s < frames - BORDER; s += step) starts.push(s);
  if (!starts.length) starts.push(-BORDER);
  if (frames > step) starts[starts.length - 1] = frames - (WINDOW - BORDER);
  return starts.map((start) => ({ start, length: Math.min(WINDOW, frames + BORDER - start) }));
}

/** The window's rows of the song's input (`bands` values a frame), zeros outside the song. */
export function chunkInput(mel: Float32Array, frames: number, bands: number, c: Chunk): Float32Array {
  const x = new Float32Array(c.length * bands);
  const from = Math.max(0, c.start);
  const to = Math.min(frames, c.start + c.length);
  x.set(mel.subarray(from * bands, to * bands), (from - c.start) * bands);
  return x;
}

/** Writes a window's answer (one value a frame) into the song's; go from the last window to the first. */
export function placeChunk(out: Float32Array, frames: number, c: Chunk, act: Float32Array): void {
  for (let i = BORDER; i < c.length - BORDER; i++) {
    const t = c.start + i;
    if (t >= 0 && t < frames) out[t] = act[i];
  }
}
