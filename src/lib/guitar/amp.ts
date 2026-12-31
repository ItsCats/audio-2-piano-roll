/**
 * The electric guitar's amp: all six strings play into one amp, as on a real guitar (a chord's strings distort
 * together; notes that each went through an amp alone sound like a keyboard). Each sound is a light copy of a captured
 * tube amp and a speaker cabinet: filter, bend, filter, bend, filter (the clean one is only a filter), with the numbers
 * in ampData.ts (tools/guitar-amp/README.md says how they were made and from what). At most three convolvers and two
 * wave shapers, so it runs live on a phone.
 */
import { AMP_DATA, AMP_RATE, type AmpNumbers } from './ampData';

export type ElectricSound = keyof typeof AMP_DATA;

/** the wave shapers take ±1: the bend is drawn over ±RANGE of the amp's own scale */
const RANGE = 6;
const CURVE_POINTS = 8193;

export function decodeFloats(base64: string, scale: number): Float32Array<ArrayBuffer> {
  const bin = atob(base64);
  const out = new Float32Array(bin.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    out[i] = ((v > 32767 ? v - 65536 : v) / 32767) * scale;
  }
  return out;
}

/** A filter's taps at another sample rate (windowed sinc), keeping its loudness: convolvers don't resample. */
export function tapsAtRate(h: Float32Array, from: number, to: number): Float32Array<ArrayBuffer> {
  if (from === to) return new Float32Array(h);
  const n = Math.ceil((h.length * to) / from);
  const out = new Float32Array(n);
  const cut = Math.min(1, to / from);
  const half = 16 / cut;
  for (let i = 0; i < n; i++) {
    const x = (i * from) / to;
    let s = 0;
    for (let k = Math.max(0, Math.ceil(x - half)); k <= Math.min(h.length - 1, Math.floor(x + half)); k++) {
      const d = x - k;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / half);
      s += h[k] * w * (d === 0 ? cut : Math.sin(Math.PI * cut * d) / (Math.PI * d));
    }
    out[i] = (s * from) / to;
  }
  return out;
}

/** The bend: free points on a tanh axis (so it never runs off its ends), moved so silence stays silent. */
export function bendAt(points: Float32Array, u: number): number {
  const v = ((Math.tanh(u) + 1) / 2) * (points.length - 1);
  const i = Math.min(points.length - 2, Math.floor(v));
  return points[i] + (points[i + 1] - points[i]) * (v - i);
}

function bendCurve(points: Float32Array, bias: number): Float32Array<ArrayBuffer> {
  const c = new Float32Array(CURVE_POINTS);
  const zero = bendAt(points, bias);
  for (let i = 0; i < CURVE_POINTS; i++) c[i] = bendAt(points, ((i / (CURVE_POINTS - 1)) * 2 - 1) * RANGE + bias) - zero;
  return c;
}

type Taps = Float32Array<ArrayBuffer>;
/** a clean amp is one plain filter; a driven one bends twice, with a filter before, between and after */
interface AmpParts {
  post: Taps;
  drive?: { pre: Taps; mid: Taps; bend1: Taps; bend2: Taps };
}

const cache = new Map<string, AmpParts>();

function parts(sound: ElectricSound, rate: number): AmpParts {
  const key = `${sound}@${rate}`;
  const have = cache.get(key);
  if (have) return have;
  const d: AmpNumbers = AMP_DATA[sound];
  const taps = (t: { v: string; k: number }, gain = 1) => tapsAtRate(decodeFloats(t.v, t.k * gain), AMP_RATE, rate);
  const out: AmpParts = { post: taps(d.post) };
  if (d.drive) {
    const c1 = decodeFloats(d.drive.bend1.v, d.drive.bend1.k);
    const c2 = decodeFloats(d.drive.bend2.v, d.drive.bend2.k);
    const mid = taps(d.drive.mid, 1 / RANGE);
    // the first bend's resting value reaches the second one through the filter between them: folded into its curve
    const sum = mid.reduce((a, b) => a + b, 0) * RANGE;
    out.drive = { pre: taps(d.drive.pre, 1 / RANGE), mid, bend1: bendCurve(c1, 0), bend2: bendCurve(c2, bendAt(c1, 0) * sum) };
  }
  cache.set(key, out);
  return out;
}

/** The amp's nodes, connected; feed the strings into `input`. */
export function buildAmp(ctx: BaseAudioContext, sound: ElectricSound): { input: AudioNode; output: AudioNode; nodes: AudioNode[] } {
  const p = parts(sound, ctx.sampleRate);
  const filter = (taps: Float32Array<ArrayBuffer>) => {
    const c = ctx.createConvolver();
    c.normalize = false;
    const b = ctx.createBuffer(1, taps.length, ctx.sampleRate);
    b.copyToChannel(taps, 0);
    c.buffer = b;
    return c;
  };
  const shaper = (curve: Float32Array<ArrayBuffer>) => {
    const w = ctx.createWaveShaper();
    w.curve = curve;
    w.oversample = '4x';
    return w;
  };
  const low = ctx.createBiquadFilter();
  low.type = 'highpass';
  low.frequency.value = 85;
  low.Q.value = 0.707;
  const d = p.drive;
  const nodes: AudioNode[] = [...(d ? [filter(d.pre), shaper(d.bend1), filter(d.mid), shaper(d.bend2)] : []), filter(p.post), low];
  for (let i = 0; i + 1 < nodes.length; i++) nodes[i].connect(nodes[i + 1]);
  return { input: nodes[0], output: low, nodes };
}
