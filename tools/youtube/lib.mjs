/** The pieces, a video's title and description, and the checks on a finished video. */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const pieces = () => JSON.parse(fs.readFileSync(path.join(here, 'pieces.json'), 'utf8')).pieces;

/** what YouTube is told about the video */
export function meta(p) {
  const title = `${p.composer.split(' ').at(-1)} – ${p.youtube ?? p.title} | Piano Tutorial`;
  if (title.length > 100) throw new Error(`Title too long for YouTube: ${title}`);
  const description = [
    `${p.about}`,
    '',
    'Blue notes are the right hand, orange notes are the left hand.',
    '',
    'Turn your own songs into videos like this, free: https://piano2vision.com',
    '',
    `Composer: ${p.composer}`,
    `Notes found by AI from this recording, so a few may be wrong: ${p.recording.by} (${p.recording.license}), ${p.recording.page}`,
    'Piano sound: Salamander Grand Piano V3 by Alexander Holm (CC BY 3.0, https://creativecommons.org/licenses/by/3.0/)',
    'Note finder: High-resolution Piano Transcription by Kong et al., ByteDance (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/)',
    '',
    `#piano #pianotutorial #${p.composer.split(' ').at(-1).toLowerCase()}`,
  ].join('\n');
  return { title, description, tags: ['piano tutorial', 'classical piano', 'falling notes', 'synthesia', 'piano2vision', p.composer, p.short, `${p.short} piano tutorial`] };
}

const probe = (f, ...a) => execFileSync('ffprobe', ['-v', 'error', ...a, '-of', 'json', f]).toString();
const seconds = (f) => Number(JSON.parse(probe(f, '-show_entries', 'format=duration')).format.duration);
const silences = (f) => {
  const err = spawnSync('ffmpeg', ['-hide_banner', '-i', f, '-vn', '-af', 'silencedetect=n=-55dB:d=2', '-f', 'null', '-']).stderr.toString();
  const s = [...err.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]);
  const e = [...err.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  return s.map((x, i) => [x, e[i] ?? Infinity]);
};
/** loudness in dB, one value per second */
const loudness = (f) => {
  const b = execFileSync('ffmpeg', ['-v', 'quiet', '-i', f, '-vn', '-f', 'f32le', '-ac', '1', '-ar', '8000', '-'], { maxBuffer: 1 << 30 });
  const x = new Float32Array(b.buffer, b.byteOffset, b.byteLength >> 2);
  return Array.from({ length: Math.floor(x.length / 8000) }, (_, i) => {
    let s = 0;
    for (let j = 0; j < 8000; j++) s += x[i * 8000 + j] ** 2;
    return 10 * Math.log10(s / 8000 + 1e-9);
  });
};
/** how alike two curves are, at the best shift up to 15 s (1 = the same shape) */
export function follows(a, b) {
  let best = -1;
  for (let o = 0; o <= 15; o++) {
    const n = Math.min(a.length, b.length - o);
    if (n < 5) break;
    const u = a.slice(0, n);
    const v = b.slice(o, o + n);
    const mu = u.reduce((s, q) => s + q, 0) / n;
    const mv = v.reduce((s, q) => s + q, 0) / n;
    let uv = 0;
    let uu = 0;
    let vv = 0;
    for (let i = 0; i < n; i++) {
      uv += (u[i] - mu) * (v[i] - mv);
      uu += (u[i] - mu) ** 2;
      vv += (v[i] - mv) ** 2;
    }
    best = Math.max(best, uv / Math.sqrt(uu * vv + 1e-9));
  }
  return best;
}

/** Problems that must stop a video, and the numbers they come from; writes sheet.jpg (12 frames). */
export function check(dir, recording) {
  const video = path.join(dir, 'video.mp4');
  const thumb = path.join(dir, 'thumbnail.jpg');
  const v = JSON.parse(probe(video, '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name')).streams[0];
  const t = JSON.parse(probe(thumb, '-show_entries', 'stream=width,height')).streams[0];
  const len = seconds(video);
  const rec = seconds(recording);
  const quiet = silences(video);
  const middle = quiet.filter(([a, b]) => a > 10 && b < len - 15 && b - a > 4);
  const end = quiet.find(([, b]) => b >= len - 0.5);
  const facts = {
    video: `${v.codec_name} ${v.width}x${v.height}`,
    seconds: Math.round(len),
    recording: Math.round(rec),
    follows: +follows(loudness(recording), loudness(video)).toFixed(2),
    silentEnd: end ? +(len - end[0]).toFixed(1) : 0,
    megabytes: Math.round(fs.statSync(video).size / 1e6),
    thumbnailKB: Math.round(fs.statSync(thumb).size / 1000),
  };
  const problems = [];
  if (v.width !== 1920 || v.height !== 1080) problems.push(`the video is ${v.width}x${v.height}`);
  if (t.width !== 1280 || t.height !== 720 || facts.thumbnailKB > 2000) problems.push('the thumbnail is not 1280x720 under 2 MB');
  if (len < rec || len > rec + 25) problems.push(`the video is ${facts.seconds} s for a ${facts.recording} s recording`);
  if (facts.follows < 0.6) problems.push(`the piano doesn’t follow the recording's loudness (${facts.follows})`);
  if (middle.length) problems.push(`silence in the middle at ${middle.map(([a]) => Math.round(a)).join(', ')} s`);
  if (facts.silentEnd > 16) problems.push(`${facts.silentEnd} s of silence at the end`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `fps=${12 / len},scale=640:-1,tile=3x4`, '-frames:v', '1', '-q:v', '4', path.join(dir, 'sheet.jpg')]);
  return { problems, facts };
}
