/**
 * The song's own recording, played on the same clock as the notes: decoded once, then scheduled in short
 * pieces a little ahead, like the notes are. (It used to be an <audio> element kept in step by small speed
 * changes; iPhone's Safari drops the sound for a moment at each of those, so the recording cut in and out.)
 * There is nothing to correct here: every piece starts at an exact sample, loops have no gap, and slower or
 * faster speeds keep the pitch (stretch.ts).
 */
import { Stretcher, toPcm, type Pcm } from './stretch';

/** length of one piece, and the crossfade between two (s) */
const PIECE = 0.5;
const SEAM = 0.003;
/** always scheduled this far ahead, so a busy page never leaves a gap (s) */
export const TRACK_AHEAD = 1.5;

interface Piece {
  src: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  end: number;
}

export class OriginalTrack {
  private pieces: Piece[] = [];
  private stream: Stretcher | null = null;
  /** the context time the next piece starts at, on a whole sample */
  private next = 0;
  /** the end of the last piece, faded into the next one's start */
  private tail: Float32Array[] | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly pcm: Pcm,
  ) {}

  static async decode(blob: Blob, sampleRate: number): Promise<Pcm> {
    const { decodeToRate } = await import('../transcription/decode');
    return toPcm(await decodeToRate(blob, sampleRate));
  }

  private onSample(t: number): number {
    return Math.round(t * this.ctx.sampleRate) / this.ctx.sampleRate;
  }

  /** Plays from `songTime` at the context time `at`, replacing whatever was scheduled from there on. */
  start(at: number, songTime: number, rate: number): void {
    this.cut(at);
    this.next = this.onSample(at);
    this.stream = new Stretcher(this.pcm, Math.round(Math.max(0, songTime) * this.pcm.sampleRate), rate);
    this.tail = null;
    this.pump(at + PIECE);
  }

  /** A loop: goes on from `songTime` at the (coming) context time `at`. */
  jump(at: number, songTime: number, rate: number): void {
    this.pump(at);
    this.start(at, songTime, rate);
  }

  /** Schedules pieces up to the context time `until`. */
  pump(until: number): void {
    if (!this.stream) return;
    const sr = this.ctx.sampleRate;
    const n = Math.round(PIECE * sr);
    const seam = Math.round(SEAM * sr);
    // (after a long stall: what is past is skipped, not played late)
    const behind = Math.floor(((this.ctx.currentTime ?? 0) - this.next) / PIECE);
    for (let i = 0; i < behind; i++) {
      this.stream.read(n);
      this.next = this.onSample(this.next + n / sr);
      this.tail = null;
    }
    while (this.next < until) {
      // the piece and a moment more, which fades out under the next piece's fade in
      const body = this.stream.read(this.tail ? n : n + seam);
      const buffer = this.ctx.createBuffer(body.length, n + seam, sr);
      const tail: Float32Array[] = [];
      body.forEach((b, c) => {
        const d = new Float32Array(n + seam);
        if (this.tail) {
          d.set(this.tail[c]);
          d.set(b, seam);
        } else d.set(b);
        tail.push(d.slice(n));
        for (let i = 0; i < seam; i++) {
          const f = (i + 0.5) / seam;
          d[i] *= f;
          d[n + i] *= 1 - f;
        }
        buffer.copyToChannel(d, c);
      });
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      src.buffer = buffer;
      src.connect(gain);
      gain.connect(this.out);
      const piece: Piece = { src, gain, start: this.next, end: this.next + (n + seam) / sr };
      src.onended = () => {
        gain.disconnect();
        this.pieces = this.pieces.filter((p) => p !== piece);
      };
      src.start(this.next);
      this.pieces.push(piece);
      this.tail = tail;
      this.next = this.onSample(this.next + n / sr);
    }
  }

  /** Silence from the context time `at` on (a few milliseconds of fade, no click). */
  private cut(at: number): void {
    const now = this.ctx.currentTime ?? 0;
    const t = Math.max(at, now);
    for (const p of this.pieces) {
      try {
        if (p.start >= t) p.src.stop(0);
        else if (p.end > t) {
          const from = Math.max(now, t - SEAM);
          p.gain.gain.setValueAtTime(1, from);
          p.gain.gain.linearRampToValueAtTime(0, Math.max(t, from + SEAM));
          p.src.stop(Math.max(t, from + SEAM));
        }
      } catch {
        /* already ended */
      }
    }
    this.pieces = this.pieces.filter((p) => p.start < t);
  }

  /** Stops now. */
  stop(): void {
    if (!this.stream) return;
    this.cut(this.ctx.currentTime ?? 0);
    this.stream = null;
  }
}
