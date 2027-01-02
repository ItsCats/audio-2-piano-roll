// Dev-only page for tests/e2e/tempo-marks.mjs: made-up piano pieces with known tempo marks, drawn with the app's notation
// library as a page picture (clean, a small blurry screenshot, a tilted photo), read by the sheet-music reader, and the
// tempo changes found on them (src/lib/omr/tempoMarks.ts).
import { loadOsmd } from '../../src/lib/sheet/render';
import { readSheetImages } from '../../src/lib/omr/homr';
import { grayFromImageData, tempoMarks } from '../../src/lib/omr';
import { tempoFromImage } from '../../src/lib/omr/tempoOcr';

export type Kind = 'clean' | 'small' | 'photo';
declare global {
  interface Window {
    readPage: (seed: number, kind: Kind, threads?: number) => Promise<unknown>;
  }
}

const rng = (s: number) => () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const pitch = (i: number) => `<pitch><step>${'CDEFGAB'[i % 7]}</step><octave>${Math.floor(i / 7)}</octave></pitch>`;

/** 18–29 bars for two hands in a random key and time, with 3–6 metronome marks on random bars ([bar, number], the first at the start). */
function makePiece(seed: number): { marks: [number, number][]; xml: string } {
  const r = rng(seed * 7919 + 1);
  for (let i = 0; i < 9; i++) r();
  const [beats, type] = [[4, 4], [3, 4], [2, 4], [6, 8]][Math.floor(r() * 4)];
  const fifths = Math.floor(r() * 9) - 4;
  const bars = 18 + Math.floor(r() * 12);
  const len = (beats * 8) / type; // in eighths
  const bpm = () => 40 + Math.floor(r() * 169);
  const at = new Map([[0, bpm()]]);
  const n = 2 + Math.floor(r() * 4);
  while (at.size < n + 1) at.set(1 + Math.floor(r() * (bars - 1)), bpm());
  let d = 32;
  const measures: string[] = [];
  for (let b = 0; b < bars; b++) {
    let x = b
      ? ''
      : `<attributes><divisions>2</divisions><key><fifths>${fifths}</fifths></key><time><beats>${beats}</beats><beat-type>${type}</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>`;
    if (at.has(b)) x += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>${type === 8 ? '<beat-unit-dot/>' : ''}<per-minute>${at.get(b)}</per-minute></metronome></direction-type><staff>1</staff></direction>`;
    for (const staff of [1, 2]) {
      for (let t = 0; t < len; ) {
        const k = Math.min(type === 8 ? (r() < 0.5 ? 3 : 1) : r() < 0.4 ? 1 : 2, len - t);
        d = Math.max(28, Math.min(41, d + Math.round((r() - 0.5) * 5)));
        x += `<note>${pitch(staff === 1 ? d : d - 13)}<duration>${k}</duration><voice>${staff}</voice><type>${k >= 2 ? 'quarter' : 'eighth'}</type>${k === 3 ? '<dot/>' : ''}<staff>${staff}</staff></note>`;
        t += k;
      }
      if (staff === 1) x += `<backup><duration>${len}</duration></backup>`;
    }
    measures.push(`<measure number="${b + 1}">${x}</measure>`);
  }
  const xml = `<?xml version="1.0"?><score-partwise version="4.0"><work><work-title>Study ${seed}</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures.join('')}</part></score-partwise>`;
  return { marks: [...at].sort((a, b) => a[0] - b[0]), xml };
}

/** The first page of the engraved piece, A4 at 200 dpi. */
async function draw(xml: string): Promise<OffscreenCanvas> {
  const { OpenSheetMusicDisplay } = await loadOsmd();
  const host = document.createElement('div');
  host.style.width = '794px';
  document.body.append(host);
  const osmd = new OpenSheetMusicDisplay(host, { autoResize: false, backend: 'svg', pageFormat: 'A4_P', pageBackgroundColor: '#FFFFFF', drawTitle: true, drawPartNames: false });
  await osmd.load(xml);
  osmd.render();
  const svg = host.querySelector('svg')!;
  const [w, h] = [svg.width.baseVal.value, svg.height.baseVal.value];
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  await img.decode();
  host.remove();
  const c = new OffscreenCanvas(1654, Math.round((1654 * h) / w));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** The page as a small screenshot (1000 px, strong JPEG), or as a photo: tilted up to 1.2°, blurred, unevenly lit. */
async function spoil(page: OffscreenCanvas, kind: Kind, seed: number): Promise<OffscreenCanvas> {
  if (kind === 'clean') return page;
  const r = rng(seed + 5);
  r();
  r();
  const photo = kind === 'photo';
  const s = photo ? 1 : 1000 / page.width;
  const c = new OffscreenCanvas(Math.round(page.width * s), Math.round(page.height * s));
  const g = c.getContext('2d')!;
  g.fillStyle = photo ? '#e9e4d8' : '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  if (photo) {
    g.translate(c.width / 2, c.height / 2);
    g.rotate(((r() - 0.5) * 2.4 * Math.PI) / 180);
    g.scale(0.94, 0.94);
    g.translate(-c.width / 2, -c.height / 2);
    g.filter = 'blur(1px)';
  }
  g.drawImage(page, 0, 0, c.width, c.height);
  g.resetTransform();
  g.filter = 'none';
  if (photo) {
    const light = g.createLinearGradient(0, 0, c.width, c.height);
    light.addColorStop(0, 'rgba(40,30,0,0.05)');
    light.addColorStop(1, 'rgba(40,30,0,0.35)');
    g.fillStyle = light;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.drawImage(await createImageBitmap(await c.convertToBlob({ type: 'image/jpeg', quality: photo ? 0.75 : 0.6 })), 0, 0);
  return c;
}

window.readPage = async (seed, kind, threads) => {
  const piece = makePiece(seed);
  const c = await spoil(await draw(piece.xml), kind, seed);
  const image = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  const { pageInfo } = await readSheetImages([{ image }], { threads, gpu: false });
  const bars = pageInfo[0].bars ?? 0;
  return {
    // (a longer piece goes on on a second page)
    marks: piece.marks.filter(([bar]) => bar < bars),
    found: (await tempoMarks(pageInfo)).map((m) => [m.bar, m.bpm]),
    start: (await tempoFromImage(grayFromImageData(image)))?.bpm ?? null,
    bars,
  };
};

document.getElementById('log')!.textContent = 'ready';
