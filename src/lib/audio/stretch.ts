/**
 * Plays audio slower or faster at the same pitch (WSOLA: overlapping windows, each moved a little to where it
 * continues the one before best). Works block by block on decoded audio, so the player can ask for the next
 * second whenever it needs it. At speed 1 it copies the audio exactly.
 */

/** The decoded recording: one Int16Array per channel (half the memory of floats). */
export interface Pcm {
  channels: Int16Array[];
  sampleRate: number;
  length: number;
}

/** window and search range (seconds): long enough for a low E string, short enough to keep picks sharp */
const WINDOW = 0.07;
const SEARCH = 0.014;
/** the search compares every 4th sample first, then every sample around the best place */
const COARSE = 4;

export function toPcm(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>): Pcm {
  const channels: Int16Array[] = [];
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
    const d = buffer.getChannelData(c);
    const x = new Int16Array(d.length);
    for (let i = 0; i < d.length; i++) x[i] = Math.max(-32768, Math.min(32767, Math.round(d[i] * 32767)));
    channels.push(x);
  }
  return { channels, sampleRate: buffer.sampleRate, length: buffer.length };
}

export class Stretcher {
  private readonly hop: number;
  private readonly search: number;
  private readonly fade: Float32Array;
  /** where the next window should start in the recording (samples, fractional) */
  private pos: number;
  /** where the last window was really taken from */
  private last = -1;
  /** finished output not handed out yet */
  private ready: Float32Array[];
  private from = 0;
  private to = 0;

  constructor(
    private readonly pcm: Pcm,
    startSample: number,
    private readonly rate: number,
  ) {
    this.hop = Math.round((WINDOW / 2) * pcm.sampleRate);
    this.search = Math.round(SEARCH * pcm.sampleRate);
    this.fade = new Float32Array(this.hop);
    for (let i = 0; i < this.hop; i++) this.fade[i] = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / this.hop);
    this.pos = startSample;
    this.ready = pcm.channels.map(() => new Float32Array(this.hop));
  }

  private at(ch: Int16Array, i: number): number {
    return i >= 0 && i < ch.length ? ch[i] : 0;
  }

  /** The place near `want` whose sound continues the audio at `next` best. */
  private align(next: number, want: number): number {
    const ch = this.pcm.channels[0];
    const score = (at: number, step: number) => {
      let xy = 0;
      let yy = 1;
      for (let i = 0; i < this.hop; i += step) {
        const b = this.at(ch, at + i);
        xy += this.at(ch, next + i) * b;
        yy += b * b;
      }
      return xy / Math.sqrt(yy);
    };
    const find = (center: number, reach: number, move: number, step: number) => {
      let best = center;
      let top = -Infinity;
      for (let d = -reach; d <= reach; d += move) {
        const s = score(center + d, step);
        if (s > top) {
          top = s;
          best = center + d;
        }
      }
      return best;
    };
    return find(find(want, this.search, COARSE, COARSE), COARSE - 1, 1, 2);
  }

  private fill(): void {
    const { channels } = this.pcm;
    const want = Math.round(this.pos);
    const next = this.last + this.hop;
    const at = this.last < 0 || want === next ? want : this.align(next, want);
    channels.forEach((ch, c) => {
      const out = this.ready[c];
      if (this.last < 0) for (let i = 0; i < this.hop; i++) out[i] = this.at(ch, at + i) / 32767;
      else
        for (let i = 0; i < this.hop; i++) {
          const f = this.fade[i];
          out[i] = (this.at(ch, next + i) * (1 - f) + this.at(ch, at + i) * f) / 32767;
        }
    });
    this.last = at;
    this.pos += this.hop * this.rate;
    this.from = 0;
    this.to = this.hop;
  }

  /** The next `n` samples of every channel (silence after the end). */
  read(n: number): Float32Array<ArrayBuffer>[] {
    const out = this.pcm.channels.map(() => new Float32Array(n));
    if (this.rate === 1) {
      const at = Math.round(this.pos);
      this.pcm.channels.forEach((ch, c) => {
        for (let i = 0; i < n; i++) out[c][i] = this.at(ch, at + i) / 32767;
      });
      this.pos += n;
      return out;
    }
    let done = 0;
    while (done < n) {
      if (this.from >= this.to) this.fill();
      const k = Math.min(n - done, this.to - this.from);
      for (let c = 0; c < out.length; c++) out[c].set(this.ready[c].subarray(this.from, this.from + k), done);
      this.from += k;
      done += k;
    }
    return out;
  }
}
