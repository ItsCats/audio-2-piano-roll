/**
 * Signal processing for the fast vocals / accompaniment split (Spleeter 2-stem, Deezer, MIT; ONNX export by
 * the sherpa-onnx project). Pure functions (no DOM, no ONNX) so they run in the worker and in unit tests.
 *
 * The ONNX nets hold only the U-Net between the STFT and the mask (public/models/spleeter/README.md):
 *   x [2, splits, 512, 1024]  magnitudes |STFT| of 44.1 kHz stereo (channel, split, frame, bin)
 *   y [2, splits, 512, 1024]  the stem's estimated magnitude (vocals net, or accompaniment net)
 * Spleeter's STFT: periodic Hann window of 4096, hop 1024, unnormalised FFT; the nets see bins 0..1023
 * (0–11 kHz) and Spleeter's 2-stem model extends its masks above that with zeros.
 *
 * Here the song's frames are cut into chunks of 512 frames (11.9 s) that overlap by CHUNK_OVERLAP frames;
 * each frame's vocal mask is the cross-fade of the masks of the chunks that hold it, so chunk edges leave
 * no seams. The vocal estimate is resynthesised straight at 22.05 kHz: the masked spectrum only has content
 * below 11 kHz, so the even samples of each 4096-point frame are half a 2048-point inverse FFT of bins
 * 0..1023 (no resampling filter needed), on the same timebase as decimate2 (sample j sits on input sample 2j).
 * The accompaniment is then the 22.05 kHz mixture minus the vocals (the two always add up to the mix).
 */
import { RealFFT } from './dsp';

export const SPLEETER_RATE = 44100;
export const SP_N_FFT = 4096;
export const SP_HOP = 1024;
/** frequency bins the nets see (0 .. 11 kHz) */
export const SP_BINS = 1024;
/** frames per net input (11.9 s) */
export const SP_FRAMES = 512;
/** frames shared by consecutive chunks (1.5 s), cross-faded */
export const CHUNK_OVERLAP = 64;
/** the sum of the squared periodic Hann window over its 4 overlapping frames (constant for hop = n/4) */
const WSUM = 1.5;
const EPS = 1e-10;

let hann: Float64Array | null = null;
/** periodic Hann window of SP_N_FFT samples (tf.signal.hann_window(periodic=True), Spleeter's) */
export function spleeterWindow(): Float64Array {
  if (hann) return hann;
  const w = new Float64Array(SP_N_FFT);
  for (let i = 0; i < SP_N_FFT; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SP_N_FFT);
  hann = w;
  return w;
}

/**
 * The frame grid for `n` samples: Spleeter's own (it puts 4096 zeros before the song and frames that from
 * sample 0): frame j covers samples [(j - 4) * 1024, j * 1024), i.e. it is centred on (j - 2) * SP_HOP, so frame
 * 0 is silence and the nets see the frames at the same positions as in Spleeter (the U-Net's strided layers
 * make its output depend on that alignment). Frames run to the last one that reaches sample n - 1, so every
 * sample has all 4 of its frames (outside the signal it is zero) and an unmasked analysis / synthesis gives
 * the input back exactly.
 */
export function frameCount(n: number): number {
  if (n <= 0) return 0;
  // centres c = (j - 2) * 1024 with c - 2048 <= n - 1 (the window [c - 2048, c + 2048) reaches sample n - 1)
  return Math.floor((n - 1 + SP_N_FFT / 2) / SP_HOP) + 3;
}

export function frameCentre(j: number): number {
  return (j - 2) * SP_HOP;
}

export interface ChunkPlan {
  frames: number;
  /** first frame of each chunk */
  starts: number[];
}

/** Chunks of SP_FRAMES frames, every SP_FRAMES - overlap frames, until the last frame is covered. */
export function planChunks(frames: number, overlap = CHUNK_OVERLAP): ChunkPlan {
  const step = SP_FRAMES - overlap;
  const starts: number[] = [];
  for (let s = 0; ; s += step) {
    starts.push(s);
    if (s + SP_FRAMES >= frames) break;
  }
  return { frames, starts };
}

/**
 * Cross-fade weight of chunk-local frame t of chunk k (of `count`): fades in over the first `overlap` frames
 * (not the first chunk) and out over the last ones (not the last chunk); the weights of two neighbouring
 * chunks add up to 1 on every shared frame.
 */
export function chunkWeight(t: number, k: number, count: number, overlap = CHUNK_OVERLAP): number {
  if (k > 0 && t < overlap) return (t + 0.5) / overlap;
  if (k < count - 1 && t >= SP_FRAMES - overlap) return 1 - (t - (SP_FRAMES - overlap) + 0.5) / overlap;
  return 1;
}

/**
 * Spectra of frames [start, start + count) of one channel: re / im of bins 0..SP_BINS-1 as
 * [frame][bin] (frame-major, like the net's input), and their magnitudes into `mag` at the same layout.
 * Frames past the end of the grid come out as zeros.
 */
export class SpleeterStft {
  private readonly fft = new RealFFT(SP_N_FFT);
  private readonly ifft = new RealFFT(SP_N_FFT / 2);
  private readonly frame = new Float64Array(SP_N_FFT);
  private readonly fRe = new Float64Array(SP_N_FFT / 2 + 1);
  private readonly fIm = new Float64Array(SP_N_FFT / 2 + 1);
  private readonly hRe = new Float64Array(SP_N_FFT / 4 + 1);
  private readonly hIm = new Float64Array(SP_N_FFT / 4 + 1);
  private readonly half = new Float64Array(SP_N_FFT / 2);

  analyse(x: Float32Array, start: number, count: number, frames: number, re: Float32Array, im: Float32Array, mag: Float32Array): void {
    const w = spleeterWindow();
    const n = x.length;
    const { frame, fRe, fIm, fft } = this;
    for (let t = 0; t < count; t++) {
      const o = t * SP_BINS;
      const j = start + t;
      if (j >= frames) {
        re.fill(0, o, o + SP_BINS);
        im.fill(0, o, o + SP_BINS);
        mag.fill(0, o, o + SP_BINS);
        continue;
      }
      const p0 = frameCentre(j) - SP_N_FFT / 2;
      if (p0 >= 0 && p0 + SP_N_FFT <= n) for (let i = 0; i < SP_N_FFT; i++) frame[i] = x[p0 + i] * w[i];
      else
        for (let i = 0; i < SP_N_FFT; i++) {
          const p = p0 + i;
          frame[i] = p >= 0 && p < n ? x[p] * w[i] : 0;
        }
      fft.forward(frame, fRe, fIm);
      for (let k = 0; k < SP_BINS; k++) {
        re[o + k] = fRe[k];
        im[o + k] = fIm[k];
        mag[o + k] = Math.hypot(fRe[k], fIm[k]);
      }
    }
  }

  /**
   * Overlap-add frame j's spectrum (bins 0..SP_BINS-1, bin 1024 and above zero) into `out` at HALF the rate:
   * out[i] holds input sample 2i. `gain` scales it (0.5: the mean of two channels added up).
   */
  synthesiseHalf(j: number, re: ArrayLike<number>, im: ArrayLike<number>, gain: number, out: Float32Array): void {
    const w = spleeterWindow();
    const { hRe, hIm, half, ifft } = this;
    const H = SP_N_FFT / 4; // 1024: the Nyquist bin of the half-rate frame
    for (let k = 0; k < H; k++) {
      hRe[k] = re[k];
      hIm[k] = im[k];
    }
    hRe[H] = 0;
    hIm[H] = 0;
    hIm[0] = 0;
    ifft.inverse(hRe, hIm, half);
    // even samples of the 4096-point inverse = (2048-point inverse) / 2; window and normalise the overlap
    const g = (0.5 * gain) / WSUM;
    const base = (frameCentre(j) - SP_N_FFT / 2) / 2;
    const m = out.length;
    for (let q = 0; q < SP_N_FFT / 2; q++) {
      const i = base + q;
      if (i < 0 || i >= m) continue;
      out[i] += half[q] * w[2 * q] * g;
    }
  }
}

/** How the vocal mask is made from the nets' outputs. */
export type MaskMode = 'ratio' | 'vocals-only';

/**
 * Vocal mask from the nets' estimates (in place into `vocals`): 'ratio' is Spleeter's soft mask
 * v² / (v² + a²) from both nets; 'vocals-only' is v / |X| (clipped to 1), from the vocals net alone.
 */
export function vocalMask(vocals: Float32Array, accomp: Float32Array | null, mag: Float32Array, mode: MaskMode): void {
  if (mode === 'ratio') {
    if (!accomp) throw new Error('the ratio mask needs both nets');
    for (let i = 0; i < vocals.length; i++) {
      const v2 = vocals[i] * vocals[i];
      const a2 = accomp[i] * accomp[i];
      vocals[i] = (v2 + EPS / 2) / (v2 + a2 + EPS);
    }
  } else {
    for (let i = 0; i < vocals.length; i++) vocals[i] = Math.min(1, Math.max(0, vocals[i] / (mag[i] + 1e-8)));
  }
}

export interface ChunkNets {
  /**
   * The nets on one chunk: input = magnitudes [2, 1, SP_FRAMES, SP_BINS] (left then right). Returns the
   * vocals net's output and, with two nets, the accompaniment net's (same layout).
   */
  (mag: Float32Array): Promise<{ vocals: Float32Array; accomp: Float32Array | null; release?: () => void }>;
}

/**
 * Separate the vocals of a 44.1 kHz stereo song. Returns the vocals as MONO (L+R)/2 at 22.05 kHz
 * (length floor(n/2), decimate2's timebase). `mode` must match the nets the runner returns.
 */
export async function spleeterVocalsHalf(
  left: Float32Array,
  right: Float32Array,
  nets: ChunkNets,
  opts: { mode?: MaskMode; overlap?: number; onChunk?: (done: number, total: number) => void; shouldStop?: () => boolean } = {},
): Promise<Float32Array> {
  const n = left.length;
  if (right.length !== n) throw new Error('channel length mismatch');
  const mode = opts.mode ?? 'ratio';
  const overlap = opts.overlap ?? CHUNK_OVERLAP;
  const frames = frameCount(n);
  const plan = planChunks(frames, overlap);
  const out = new Float32Array(Math.floor(n / 2));
  if (!frames) return out;
  const plane = SP_FRAMES * SP_BINS;
  const stft = new SpleeterStft();
  const re = [new Float32Array(plane), new Float32Array(plane)];
  const im = [new Float32Array(plane), new Float32Array(plane)];
  const mag = new Float32Array(2 * plane);
  // the previous chunk's masks on its last `overlap` frames (both channels), weighted
  const tail = new Float32Array(2 * overlap * SP_BINS);
  const sRe = new Float64Array(SP_BINS);
  const sIm = new Float64Array(SP_BINS);
  const count = plan.starts.length;
  for (let k = 0; k < count; k++) {
    if (opts.shouldStop?.()) throw new DOMException('Separation canceled', 'AbortError');
    const st = plan.starts[k];
    stft.analyse(left, st, SP_FRAMES, frames, re[0], im[0], mag.subarray(0, plane));
    stft.analyse(right, st, SP_FRAMES, frames, re[1], im[1], mag.subarray(plane));
    const r = await nets(mag);
    const mask = r.vocals;
    vocalMask(mask, r.accomp, mag, mode);
    const last = k === count - 1;
    const keepFrom = last ? SP_FRAMES : SP_FRAMES - overlap;
    for (let t = 0; t < SP_FRAMES; t++) {
      const j = st + t;
      if (j >= frames) break;
      const wgt = chunkWeight(t, k, count, overlap);
      if (t >= keepFrom) {
        // held until the next chunk adds its share
        for (let c = 0; c < 2; c++) {
          const src = c * plane + t * SP_BINS;
          const dst = (c * overlap + (t - keepFrom)) * SP_BINS;
          for (let b = 0; b < SP_BINS; b++) tail[dst + b] = mask[src + b] * wgt;
        }
        continue;
      }
      sRe.fill(0);
      sIm.fill(0);
      for (let c = 0; c < 2; c++) {
        const o = t * SP_BINS;
        const mo = c * plane + o;
        const shared = k > 0 && t < overlap;
        const to = (c * overlap + t) * SP_BINS;
        const cr = re[c];
        const ci = im[c];
        for (let b = 0; b < SP_BINS; b++) {
          const m = shared ? tail[to + b] + mask[mo + b] * wgt : mask[mo + b];
          sRe[b] += cr[o + b] * m;
          sIm[b] += ci[o + b] * m;
        }
      }
      stft.synthesiseHalf(j, sRe, sIm, 0.5, out);
    }
    r.release?.();
    opts.onChunk?.(k + 1, count);
  }
  return out;
}

/** Number of net runs (chunks) for `seconds` of audio (time estimates). */
export function spleeterChunks(seconds: number): number {
  return planChunks(frameCount(Math.round(seconds * SPLEETER_RATE))).starts.length;
}
