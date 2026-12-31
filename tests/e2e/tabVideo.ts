/**
 * A made-up guitar video for tests/e2e/guitar-video-tab.mjs: our own test riff (tests/guitar/clip.ts) as the
 * sound, and its tab drawn over a moving picture. Rendered in the browser (mediabunny, WebM), never stored.
 */
import { AudioBufferSource, BufferTarget, CanvasSource, Output, QUALITY_HIGH, WebMOutputFormat } from 'mediabunny';
import { CLIP_NOTES, CLIP_SECONDS, CLIP_SR, parityClip } from '../guitar/clip';

export interface TabVideoLook {
  /** pages with a playing line, one long scrolling tab, or no tab at all */
  kind: 'pages' | 'scroll' | 'none';
  /** half steps the guitar is tuned down on the tab: the frets drawn are that much higher */
  down?: number;
  dark?: boolean;
  font?: string;
  /** a guitar neck in the picture too: six more straight lines, and frets */
  neck?: boolean;
}

const W = 960;
const H = 540;
const S = 22;
const TOP = 390;
const FPS = 20;

export async function makeTabVideo({ kind, down = 0, dark = true, font = '600 20px sans-serif', neck = false }: TabVideoLook): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(W, H);
  const c = canvas.getContext('2d')!;
  const target = new BufferTarget();
  const out = new Output({ format: new WebMOutputFormat(), target });
  const video = new CanvasSource(canvas, { codec: 'vp8', bitrate: QUALITY_HIGH });
  const audio = new AudioBufferSource({ codec: 'opus', bitrate: 160_000 });
  out.addVideoTrack(video, { frameRate: FPS });
  out.addAudioTrack(audio);
  await out.start();
  // notes that start together are one column
  const cols: { t: number; x: number; notes: [number, number][] }[] = [];
  for (const n of [...CLIP_NOTES].sort((a, b) => a.start - b.start)) {
    const last = cols[cols.length - 1];
    if (last && n.start - last.t < 0.11) last.notes.push([n.string, n.fret + down]);
    else cols.push({ t: n.start, x: 0, notes: [[n.string, n.fret + down]] });
  }
  const PER = 9;
  cols.forEach((k, i) => (k.x = kind === 'scroll' ? k.t * 150 : 50 + (i % PER) * 100));
  const [ink, back, line] = dark ? ['#f4f4f4', 'rgba(16,16,20,0.82)', '#9a9a9a'] : ['#111', 'rgba(250,250,250,0.95)', '#777'];
  const draw = (t: number) => {
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#31465e');
    g.addColorStop(1, '#7a4a35');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // something that moves, also behind the tab
    c.fillStyle = 'rgba(230,200,150,0.5)';
    for (let i = 0; i < 5; i++) {
      c.beginPath();
      c.arc(150 + i * 170 + 60 * Math.sin(t * 1.3 + i), 260 + 150 * Math.cos(t * 0.9 + i * 2), 60, 0, 7);
      c.fill();
    }
    if (neck) {
      c.fillStyle = '#4b2f1f';
      c.fillRect(0, 60, W, 6 * 27);
      c.fillStyle = '#d8d8d8';
      for (let x = 70; x < W; x += 95) c.fillRect(x, 60, 3, 6 * 27);
      for (let k = 0; k < 6; k++) c.fillRect(0, 73 + k * 27, W, 2);
    }
    if (kind === 'none') return;
    c.fillStyle = back;
    c.fillRect(0, TOP - 40, W, 5 * S + 80);
    c.fillStyle = line;
    for (let k = 0; k < 6; k++) c.fillRect(0, TOP + k * S, W, 1.5);
    let page = 0;
    while (cols[(page + 1) * PER] && t >= cols[(page + 1) * PER].t - 0.15) page++;
    const show = kind === 'scroll' ? cols : cols.slice(page * PER, (page + 1) * PER);
    const dx = kind === 'scroll' ? 300 - t * 150 : 0;
    c.font = font;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const k of show)
      for (const [s, f] of k.notes) {
        const y = TOP + (s - 1) * S + 1;
        const w = c.measureText(String(f)).width + 4;
        c.fillStyle = dark ? '#141418' : '#fafafa';
        c.fillRect(k.x + dx - w / 2, y - 3, w, 6);
        c.fillStyle = ink;
        c.fillText(String(f), k.x + dx, y);
      }
    // the playing line: a quarter of a second late, as in real videos
    let x = 300;
    if (kind === 'pages') {
      const u = t - 0.25;
      const i = show.findIndex((k) => k.t > u);
      const a = show[i < 0 ? show.length - 1 : Math.max(0, i - 1)];
      const b = i < 0 ? { t: a.t + 0.6, x: a.x + 100 } : show[Math.max(i, 1)] ?? a;
      x = a.x + (b.t > a.t ? Math.max(0, Math.min(1, (u - a.t) / (b.t - a.t))) * (b.x - a.x) : 0);
    }
    c.fillStyle = dark ? '#ffcf5a' : '#d02020';
    c.fillRect(x, TOP - 10, 2, 5 * S + 20);
  };
  for (let i = 0; i < CLIP_SECONDS * FPS; i++) {
    draw(i / FPS);
    await video.add(i / FPS, 1 / FPS);
  }
  const y = parityClip();
  const rate = 48000;
  const ctx = new OfflineAudioContext(1, Math.ceil(CLIP_SECONDS * rate), rate);
  const buf = ctx.createBuffer(1, y.length, CLIP_SR);
  buf.copyToChannel(y as Float32Array<ArrayBuffer>, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  await audio.add(await ctx.startRendering());
  await out.finalize();
  return new Uint8Array(target.buffer!);
}

export { CLIP_NOTES };
