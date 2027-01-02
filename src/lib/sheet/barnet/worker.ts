/// <reference lib="webworker" />
/**
 * Dedicated module worker: the barline model (public/models/barnet/, our own small network trained
 * on public-domain / CC0 scores from PDMX) on onnxruntime-web's WASM backend, one thread. Makes the
 * input frames (features.ts), runs the model (beat, downbeat and compound activations) and decodes
 * the bars (decode.ts) — for a song made from audio also the tracker's tempo refined with them
 * (audio.ts), for a played-in MIDI file the bars of a free tempo (played.ts) — all off the main thread.
 */
import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { PedalRange, TempoInfo } from '../../music/types';
import { tempoFrom } from '../beatthis/bars';
import { refineTempo, type Refined } from './audio';
import { decodeBars, type BarResult } from './decode';
import { barnetFrames, type BarnetNote } from './features';
import { playedStrengths, PLAYED, startOfMusic } from './played';

declare const self: DedicatedWorkerGlobalScope;

export interface BarnetRequest {
  id: number;
  modelUrl: string;
  notes: BarnetNote[];
  pedal: PedalRange[];
  firstNote: number;
  /** Beats per bar of the old estimate (a nudge toward its meter family). */
  hintBeatsPerBar?: number;
  /** A song made from audio: the beat tracker's tempo, refined with the model (audio.ts refineTempo). */
  tracker?: TempoInfo;
  /** Answer with the model's bar-line strengths too (50 a second), for the beats heard in a recording (../beatthis). */
  strengths?: boolean;
  /** A played-in MIDI file: its beat grid, for a free tempo (played.ts). */
  played?: boolean;
}
export type BarnetResponse = { id: number; ok: true; result: BarResult | null; refined?: Refined; downbeat?: Float32Array; tempo?: TempoInfo } | { id: number; ok: false; error: string };

let session: Promise<ort.InferenceSession> | null = null;

function getSession(url: string): Promise<ort.InferenceSession> {
  if (!session) {
    ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    session = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`barline model: HTTP ${res.status}`);
      return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    })();
    session.catch(() => (session = null));
  }
  return session;
}

self.onmessage = async (e: MessageEvent<BarnetRequest>) => {
  const { id, modelUrl, notes, pedal, firstNote, hintBeatsPerBar, tracker, strengths, played } = e.data;
  try {
    const s = await getSession(modelUrl);
    const { data, frames: T } = barnetFrames(notes, pedal);
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, [1, 176, T]) });
    const act = out[s.outputNames[0]];
    if (!act || act.dims.length !== 3 || act.dims[1] !== 3 || act.dims[2] !== T) throw new Error('barline model: unexpected output');
    const a = act.data as Float32Array;
    const rows: [Float32Array, Float32Array, Float32Array] = [a.subarray(0, T), a.subarray(T, 2 * T), a.subarray(2 * T, 3 * T)];
    const result = decodeBars(rows, firstNote, { hintBeatsPerBar }) ?? null;
    const refined = tracker && result ? refineTempo(tracker, rows, firstNote, result) : undefined;
    const tempo = played ? tempoFrom(...playedStrengths(rows[0], rows[1]), notes, PLAYED) : null;
    self.postMessage({ id, ok: true, result, ...(tempo ? { tempo: startOfMusic(tempo, rows[1], firstNote) } : {}), ...(refined ? { refined } : {}), ...(strengths ? { downbeat: rows[1].slice() } : {}) } satisfies BarnetResponse);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies BarnetResponse);
  }
};
