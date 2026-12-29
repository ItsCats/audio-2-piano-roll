/**
 * The guitar section in Playwright Chromium (dev server, cross-origin isolated routes):
 *
 *   node tests/e2e/guitar.mjs [--port 5393] [--shots DIR]
 *
 *  - a song without a guitar part: the Studio is as before (two views, five panel tabs, no Guitar view);
 *  - Import → "Guitar" → "Guitar only" + "High accuracy" with the synthetic test clip (tests/guitar/clip.ts,
 *    rendered here, never stored): the timeline says "Finding the guitar notes", the Studio opens in the
 *    Guitar view with a guitar part from the model, the Guitar panel tab says where it came from;
 *  - the sound picked on the Import page ("Crunch") is the part's; the Guitar panel changes it while it plays;
 *  - the 3D guitar neck draws and lights up the note being played; the printed tab (the other look, and the one
 *    a browser without WebGL gets) draws too; the recording plays, and the switch on the stage changes to the
 *    guitar sound and back;
 *  - tapping a
 *    note opens the fix card; picking another string moves it (undo puts it back), and the fix is saved
 *    (still there after a reload);
 *  - a piano song gets a guitar part with "Show as guitar" (Notes tab), and the view switch shows Guitar;
 *  - screenshots: desktop 1440×900, iPhone 14 portrait and landscape (the song copied into that context).
 * Screenshots go to --shots (default: the OS temp folder), never into the repo.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1];
};
const port = Number(opt('port', '5393'));
const shots = opt('shots', fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-guitar-')));
fs.mkdirSync(shots, { recursive: true });
const { chromium, devices } = await import('playwright');

let failed = 0;
const ok = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`);
  if (!cond) failed++;
  return cond;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

// (fs.allow: node_modules may be a link to a shared folder, e.g. in a git worktree; the fonts load from it)
const server = await createServer({ server: { port, strictPort: true, fs: { allow: [process.cwd(), fs.realpathSync('node_modules')] } }, logLevel: 'error' });
await server.listen();
const base = `http://localhost:${port}`;
const clip = await server.ssrLoadModule('/tests/guitar/clip.ts');
const wav = { name: 'Guitar riff.wav', mimeType: 'audio/wav', buffer: Buffer.from(clip.wavFloat32(clip.parityClip(), clip.CLIP_SR)) };
// (software 3D: the guitar neck needs WebGL)
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });

/** The Guitar view's geometry (GuitarView sets it on the canvas): playhead x, px per second, top tab line, gap between
 *  tab lines, layout kind, where the guitar beside the tab starts (-1: hidden). */
const layoutOf = async (page) => {
  const s = await page.locator('[data-testid="guitar-canvas"]').getAttribute('data-layout');
  const [hitX, pps, staffY, lineGap, kind, guitarX] = s.split(',');
  return { hitX: +hitX, pps: +pps, staffY: +staffY, lineGap: +lineGap, kind, guitarX: +guitarX };
};
const guitarNotes = (page) => page.evaluate(() => window.__studio.getState().song?.guitar?.parts[0]?.notes ?? []);
/** dark (fret numbers) pixels in the tab, and colored pixels on the guitar beside it (wood, the lit dots) */
const lanePixels = (page, guitarX) =>
  page.evaluate((gx) => {
    const c = document.querySelector('[data-testid="guitar-canvas"]');
    const ctx = c.getContext('2d');
    const k = c.width / c.getBoundingClientRect().width;
    const tabW = gx > 0 ? Math.round(gx * k) : c.width;
    const t = ctx.getImageData(0, 0, tabW, c.height).data;
    let ink = 0;
    for (let i = 0; i < t.length; i += 4 * 5) if (t[i] + t[i + 1] + t[i + 2] < 160) ink++;
    let blue = 0;
    let wood = 0;
    if (gx > 0) {
      const g = ctx.getImageData(tabW, 0, c.width - tabW, c.height).data;
      for (let i = 0; i < g.length; i += 4 * 3) {
        if (g[i + 2] > 150 && g[i] < 110) blue++;
        if (g[i] > g[i + 2] + 15 && g[i] < 110) wood++;
      }
    }
    return { ink, blue, wood };
  }, guitarX);

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  // guitar recordings fetched (the browser's own resource log fills up in dev mode)
  const guitarRecs = [];
  page.on('requestfinished', (r) => {
    if (r.url().includes('/samples/guitar/')) guitarRecs.push(r.url());
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // ---- a song without a guitar part: the Studio as before
  await page.goto(`${base}/studio`);
  await page.getByRole('button', { name: 'Demo' }).click();
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 60000 });
  await page.waitForFunction(() => window.__studio?.getState().song, null, { timeout: 30000 });
  await sleep(500);
  const views = await page.getByRole('radiogroup', { name: 'View' }).first().getByRole('radio').allTextContents();
  ok(views.length === 2, 'piano song: the view switch has Piano roll and Sheet music only', views);
  const panelTabs = await page.locator('aside [role="tablist"] [role="tab"]').count();
  ok(panelTabs === 5, 'piano song: five panel tabs (no Guitar tab)', panelTabs);
  ok((await page.locator('[data-testid="guitar-view"]').count()) === 0, 'piano song: no Guitar view');
  const demoId = await page.evaluate(() => window.__studio.getState().song.id);

  // ---- "Show as guitar" on the piano song
  await page.locator('aside [role="tab"]', { hasText: 'Notes' }).click();
  await page.getByTestId('make-guitar-part').click();
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
  const fromPiano = await guitarNotes(page);
  ok(fromPiano.length > 20, 'Show as guitar: the demo gets a guitar part', fromPiano.length);
  ok(
    fromPiano.every((n) => n.fret >= 0 && [64, 59, 55, 50, 45, 40][n.string - 1] + n.fret === n.midi),
    'Show as guitar: every note’s string and fret play its pitch',
  );
  ok((await page.getByRole('radiogroup', { name: 'View' }).first().getByRole('radio').count()) === 3, 'Show as guitar: the view switch now has Guitar');
  await sleep(600);
  await shot(page, 'desktop-1440-from-piano');

  // ---- Import as guitar
  await page.goto(`${base}/import`);
  await sleep(300);
  guitarRecs.length = 0;
  await page.getByRole('radio', { name: 'Guitar', exact: true }).click();
  await page.getByRole('radio', { name: 'Guitar only' }).click();
  await page.getByRole('radio', { name: 'High accuracy' }).click();
  await page.getByRole('radio', { name: 'Crunch' }).click();
  ok(await page.getByTestId('guitar-options').isVisible(), 'Import: the Guitar options show');
  ok((await page.getByText('What kind of recording is it?').count()) === 1, 'Import: piano detection options are hidden for guitar');
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('piano2vision-import-prefs') ?? '{}').guitar);
  ok(prefs?.on === true && prefs.input === 'guitar' && prefs.model === 'high' && prefs.sound === 'crunch', 'Import: the Guitar choices (the sound too) are remembered', prefs);
  await shot(page, 'desktop-1440-import');
  const t0 = Date.now();
  await page.locator('[role="button"] input[type="file"]').first().setInputFiles(wav);
  const sawLabel = await page
    .getByText('Finding the guitar notes')
    .first()
    .waitFor({ timeout: 60000 })
    .then(() => true)
    .catch(() => false);
  ok(sawLabel, 'Import: the timeline says “Finding the guitar notes”');
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 240000 });
  const importMs = Date.now() - t0;
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
  const song = await page.evaluate(() => {
    const s = window.__studio.getState().song;
    return { id: s.id, title: s.title, method: s.transcription.method, pianoNotes: s.arrangements.hard.notes.length, part: s.guitar?.parts[0] };
  });
  ok(!!song.part && song.part.source.kind === 'transcribed' && song.part.source.model === 'high' && song.part.source.input === 'guitar', 'Import: the song has a transcribed guitar part', song.part?.source);
  ok(song.part.sound === 'crunch', 'Import: the part plays with the sound picked on the Import page', song.part.sound);
  ok(song.part.notes.length >= 25, 'Import: the model found the riff’s notes', { notes: song.part.notes.length, played: clip.CLIP_NOTES.length, ms: importMs });
  ok(song.pianoNotes > 0 && song.method === 'basic-pitch', 'Import: the song also has piano notes and an existing method value (older versions open it)', song);
  ok(await page.evaluate(() => window.__guitarUi.getState().view), 'Import: the Studio opens in the Guitar view');
  // the guitar version never talks about the piano: its panel tabs, the transport, the menu
  const gtabs = await page.locator('aside [role="tablist"] [role="tab"]').allTextContents();
  ok(gtabs.join('|') === 'Guitar|Sound|Song', 'Guitar view: the panel has the Guitar, Sound and Song tabs only', gtabs);
  const pianoWords = [];
  for (const name of ['Guitar', 'Sound', 'Song']) {
    await page.locator('aside [role="tab"]', { hasText: name }).click();
    await sleep(300);
    pianoWords.push(
      ...(await page.evaluate(() => {
        const out = [];
        const vis = (el) => !!el && el.getBoundingClientRect().width > 0;
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) if (/piano/i.test(n.textContent) && vis(n.parentElement)) out.push(n.textContent.trim().slice(0, 80));
        for (const el of document.querySelectorAll('[aria-label],[title]'))
          for (const a of ['aria-label', 'title']) {
            const v = el.getAttribute(a);
            // the view switch's "Piano roll" goes back to the piano view on purpose
            if (v && /piano/i.test(v) && v !== 'Piano roll' && vis(el)) out.push(`${a}: ${v}`);
          }
        return out;
      })),
    );
  }
  // the view switch's "Piano roll" label, and the site's name, are the only ones left
  const leftover = [...new Set(pianoWords)].filter((t) => t !== 'Piano roll' && !/^Piano2Vision$/.test(t));
  ok(leftover.length === 0, 'Guitar view: no piano wording in the panel tabs, transport or menu', leftover);
  ok((await page.getByRole('link', { name: 'Guitar Studio' }).count()) > 0, 'Guitar view: the menu says Guitar Studio');
  await page.locator('aside [role="tab"]', { hasText: 'Guitar' }).click();
  const src = await page.getByTestId('guitar-part-source').textContent();
  ok(/high-accuracy guitar model in a guitar-only recording/.test(src ?? ''), 'Guitar panel: says where the part came from', src);
  const unsureText = (await page.getByTestId('guitar-unsure-text').textContent()) ?? '';
  const unsureNotes = song.part.notes.filter((n) => n.conf !== undefined && n.conf < 0.5).length;
  ok(unsureNotes > 0 && unsureText.includes(`the ${unsureNotes} note`), 'Guitar panel: the least sure notes are counted (dotted orange underline)', { unsureNotes, unsureText });
  ok((await page.getByTestId('guitar-rebuild-piano').count()) === 1 && (await page.getByTestId('guitar-back-to-heard').isDisabled()), 'Guitar panel (transcribed part): rebuild piano notes; nothing moved yet to put back');
  const header = await page.evaluate(() => ({
    exportVideo: [...document.querySelectorAll('header button')].some((b) => /Export Video/.test(b.textContent ?? '')),
    practiceTab: [...document.querySelectorAll('aside [role="tab"]')].some((b) => /Practice/.test(b.textContent ?? '')),
    handButton: !!document.querySelector('button[aria-label^="Computer plays"]'),
    stageFullscreenButton: !!document.querySelector('[data-fullscreen] > button[data-fs-enter]'),
    headerFullscreenButton: !!document.querySelector('[data-testid="guitar-fullscreen"]'),
  }));
  ok(!header.exportVideo && !header.practiceTab && !header.handButton && !header.stageFullscreenButton && header.headerFullscreenButton, 'Guitar view: no Export Video, Practice tab or hand button; Full screen in the header, off the notes', header);

  // ---- the guitar neck draws: gold where a note is played, on the 3D canvas (read right after it draws)
  await page.evaluate(() => window.__pv.getPlayer().seek(0.45));
  await sleep(900);
  ok((await page.getByTestId('guitar-view').getAttribute('data-look')) === 'neck', 'Guitar view: opens with the guitar neck');
  const neckPx = async () => {
    const png = (await page.getByTestId('guitar-view').screenshot()).toString('base64');
    return page.evaluate(async (b64) => {
      const im = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(im.width, im.height);
      const g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      // (without the tab on top and the switch at the bottom left)
      const y0 = Math.round(im.height * 0.34);
      const d = g.getImageData(300, y0, im.width - 300, im.height - y0).data;
      let gold = 0;
      let wood = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > 235 && d[i + 1] > 150 && d[i + 1] < 205 && d[i + 2] < 90) gold++;
        if (d[i] > 50 && d[i] < 130 && d[i] > d[i + 2] * 1.8 && d[i] > d[i + 1] * 1.5) wood++;
      }
      return { gold, wood };
    }, png);
  };
  const lit = await neckPx();
  ok(lit.gold > 300 && lit.wood > 20000, 'Guitar neck: the wood draws, and the note being played is lit gold', lit);
  await shot(page, 'desktop-1440-neck');
  const words = await page.evaluate(() => document.querySelector('aside').textContent);
  ok(!/finger/i.test(words), 'Guitar panel: says nothing about fingers');

  // ---- the other look: the printed tab, with the guitar beside it
  await page.getByRole('radio', { name: 'Printed tab' }).click();
  await sleep(500);
  const L = await layoutOf(page);
  const px = await lanePixels(page, L.guitarX);
  ok(px.ink > 200 && px.wood > 2000 && px.blue > 20, 'Guitar view: the tab draws, and the guitar beside it lights up the note being played', px);
  ok(L.lineGap >= 30 && L.kind === 'wide' && L.guitarX > L.hitX, 'Guitar view (desktop): tab lines far enough apart for big fret numbers, the guitar on the right', L);
  const capText = await page.locator('[data-testid="guitar-now"]').textContent();
  ok(/^Now: .*(fret \d+|open|\d)/.test(capText ?? ''), 'Guitar view: says in words what is played now', capText);
  await shot(page, 'desktop-1440-guitar');
  await page.getByRole('radio', { name: 'Guitar neck' }).click();
  await sleep(700);
  ok((await neckPx()).gold > 300, 'Guitar neck: comes back after the printed tab');

  // ---- playback with the plucked-string voice
  await page.evaluate(() => window.__pv.getPlayer().play());
  await sleep(1500);
  const play = await page.evaluate(() => ({ playing: window.__pv.getPlayer().isPlaying, t: window.__pv.getPlayer().getTime(), guitarVoice: !!window.__pv.getPlayer().altVoice }));
  ok(play.playing && play.t > 0.5 && play.guitarVoice, 'Guitar view: plays with the guitar voice', play);
  // the panel's sound choice changes the part and the voice, while it plays
  await page.locator('aside [role="tab"]', { hasText: 'Sound' }).click();
  // the recording plays by default, the guitar sound is silent; the switch on the stage changes that
  const levels = () =>
    page.evaluate(() => {
      const p = window.__pv.getPlayer();
      return { original: +p.originalGain.gain.value.toFixed(2), guitar: +p.altVoice.out.gain.value.toFixed(2), apart: Math.abs((p.originalEl?.currentTime ?? 99) - p.getTime()) };
    });
  const lv1 = await levels();
  ok(lv1.original > 0.5 && lv1.guitar === 0 && lv1.apart < 0.3, 'Guitar view: the recording plays, in step with the tab', lv1);
  ok(guitarRecs.length === 0, 'Guitar sound: nothing is downloaded while the recording plays', guitarRecs.length);
  await page.getByTestId('guitar-source').getByRole('radio', { name: 'Guitar' }).click();
  await sleep(500);
  const lv2 = await levels();
  ok(lv2.original < 0.05 && lv2.guitar > 0.5, 'Guitar view: the switch plays the guitar sound instead', lv2);
  for (let i = 0; i < 60 && guitarRecs.filter((u) => u.includes('/crunch/')).length < 82; i++) await sleep(500);
  // (the short riff may have ended while the sounds loaded)
  await page.evaluate(() => {
    const p = window.__pv.getPlayer();
    p.seek(0);
    if (!p.isPlaying) void p.play();
  });
  await sleep(300);
  await page.getByLabel('Guitar sound').selectOption('distorted');
  await sleep(500);
  const snd = await page.evaluate(() => ({ part: window.__studio.getState().song.guitar.parts[0].sound, voice: window.__pv.getPlayer().altVoice?.getSound?.(), playing: window.__pv.getPlayer().isPlaying }));
  ok(snd.part === 'distorted' && snd.voice === 'distorted' && snd.playing, 'Guitar panel: the sound choice changes the part and the playback sound', snd);
  // each sound plays its own recordings
  for (let i = 0; i < 60 && guitarRecs.filter((u) => u.includes('/distorted/')).length < 82; i++) await sleep(500);
  const recs = Object.fromEntries(['acoustic', 'clean', 'crunch', 'distorted'].map((k) => [k, guitarRecs.filter((u) => u.includes(`/${k}/`)).length]));
  ok(recs.crunch === 82 && recs.distorted === 82 && recs.acoustic === 0 && recs.clean === 0, 'Guitar sound: loads the picked sounds’ recordings only', recs);
  await page.locator('aside [role="tab"]', { hasText: 'Guitar' }).click();
  // a hand muted earlier (piano practice) never silences the guitar
  const muted = await page.evaluate(() => {
    const p = window.__pv.getPlayer();
    p.setOptions({ hands: { L: true, R: false } });
    const n = p.events.length;
    p.setOptions({ hands: { L: true, R: true } });
    return { events: n, notes: window.__studio.getState().song.guitar.parts[0].notes.length };
  });
  ok(muted.events >= muted.notes * 2, 'Guitar view: muting the right hand does not mute the guitar', muted);
  await shot(page, 'desktop-1440-guitar-playing');
  await page.evaluate(() => window.__pv.getPlayer().pause());

  // ---- tap a note, move it to another string, undo, redo, saved
  await page.evaluate(() => window.__pv.getPlayer().seek(0));
  await sleep(300);
  const notes = await guitarNotes(page);
  const target = notes.find((n) => n.start > 1 && n.start < 4 && n.fret > 0 && n.midi >= 50) ?? notes[0];
  const L2 = await layoutOf(page);
  const line = target.string - 1; // high e on top
  const box = await page.locator('[data-testid="guitar-canvas"]').boundingBox();
  await page.mouse.click(box.x + L2.hitX + target.start * L2.pps, box.y + L2.staffY + line * L2.lineGap);
  const fix = page.getByTestId('guitar-fix');
  ok(await fix.waitFor({ timeout: 5000 }).then(() => true).catch(() => false), 'Tap a note: the fix card opens', target);
  await shot(page, 'desktop-1440-guitar-fix');
  const alt = fix.locator('button[aria-pressed="false"]').first();
  await alt.click();
  await sleep(300);
  const moved = (await guitarNotes(page)).find((n) => n.id === target.id);
  ok(moved && moved.string !== target.string && moved.fixed === true && [64, 59, 55, 50, 45, 40][moved.string - 1] + moved.fret === target.midi, 'Fix: the note moved to another string at the same pitch', { from: [target.string, target.fret], to: moved && [moved.string, moved.fret] });
  await page.keyboard.press('Control+z');
  await sleep(200);
  const undone = (await guitarNotes(page)).find((n) => n.id === target.id);
  ok(undone.string === target.string && !undone.fixed, 'Fix: Ctrl+Z puts it back');
  await page.keyboard.press('Control+Shift+z');
  await sleep(1200); // the Studio saves 0.6 s after an edit
  await page.reload();
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
  await page.waitForFunction(() => window.__studio?.getState().song?.guitar, null, { timeout: 30000 });
  const saved = (await guitarNotes(page)).find((n) => n.id === target.id);
  ok(saved && saved.string === moved.string && saved.fixed === true && saved.heard?.string === target.string && saved.heard?.fret === target.fret, 'Fix: saved (still there after a reload), remembering where the model heard it');
  await page.locator('aside [role="tab"]', { hasText: 'Guitar' }).click();
  await page.getByTestId('guitar-back-to-heard').click();
  await sleep(200);
  const restored = (await guitarNotes(page)).find((n) => n.id === target.id);
  ok(restored.string === target.string && restored.fret === target.fret && !restored.heard, 'Back to what the model heard: the note is on its first string again');
  await page.keyboard.press('Control+z');
  // rebuild the piano notes from the tab (one undo step)
  await page.getByTestId('guitar-rebuild-piano').click();
  await sleep(300);
  const rebuilt = await page.evaluate(() => {
    const s = window.__studio.getState().song;
    return { piano: s.base.map((n) => n.midi).sort((a, b) => a - b).join(), guitar: s.guitar.parts[0].notes.map((n) => n.midi).sort((a, b) => a - b).join() };
  });
  ok(rebuilt.piano === rebuilt.guitar, 'Rebuild piano notes from the tab: the piano notes are the guitar notes');
  // the Guitar view is forced only on the first open after the import
  await page.getByRole('radio', { name: 'Piano roll' }).first().click();
  await page.goto(`${base}/library`);
  await page.goto(`${base}/studio/${song.id}`);
  await page.waitForFunction(() => window.__studio?.getState().song, null, { timeout: 30000 });
  await sleep(500);
  ok((await page.getByTestId('guitar-view').count()) === 0, 'Opening the song again keeps the view picked last (Piano roll)');
  await page.getByRole('radio', { name: 'Guitar', exact: true }).first().click();
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });

  // ---- "Full song": separated first (SCNet in the browser), then the normal model on the "other" stem
  await page.goto(`${base}/import`);
  await page.getByRole('radio', { name: 'Full song' }).click();
  await page.getByRole('radio', { name: 'Normal' }).click();
  const t1 = Date.now();
  await page.locator('[role="button"] input[type="file"]').first().setInputFiles({ ...wav, name: 'Guitar riff full.wav' });
  const sawSep = await page
    .getByText('Removing singing, drums and bass')
    .first()
    .waitFor({ timeout: 60000 })
    .then(() => true)
    .catch(() => false);
  ok(sawSep, 'Full song: the timeline says “Removing singing, drums and bass”');
  await page.waitForURL(/\/studio\/[^/]+$/, { timeout: 600000 });
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
  const mix = await page.evaluate(() => {
    const s = window.__studio.getState().song;
    return { source: s.guitar?.parts[0]?.source, notes: s.guitar?.parts[0]?.notes.length, separation: s.transcription.separation, warnings: s.transcription.warnings };
  });
  ok(mix.source?.input === 'mix-other' && mix.source.model === 'normal' && mix.separation?.engine === 'scnet-browser' && mix.notes >= 15, 'Full song: separated in the browser, then the guitar notes found', { ...mix, ms: Date.now() - t1 });
  // back to the guitar-only song for the rest
  await page.goto(`${base}/studio/${song.id}`);
  await page.getByTestId('guitar-view').waitFor({ timeout: 30000 });
  await page.waitForFunction(() => window.__studio?.getState().song?.guitar, null, { timeout: 30000 });

  // ---- the song for the phone screenshots
  const record = await page.evaluate(
    (id) =>
      new Promise((resolve, reject) => {
        const rq = indexedDB.open('pianovision');
        rq.onerror = () => reject(rq.error);
        rq.onsuccess = () => {
          const g = rq.result.transaction('songs').objectStore('songs').get(id);
          g.onsuccess = () => resolve({ ...g.result, hasAudio: false });
          g.onerror = () => reject(g.error);
        };
      }),
    song.id,
  );
  ok(errors.length === 0, 'no page errors (desktop)', errors);
  await ctx.close();

  for (const [name, viewport] of [
    ['iphone14-portrait', null],
    ['iphone14-landscape', { width: 844, height: 390 }],
  ]) {
    const dev = devices['iPhone 14'];
    const c2 = await browser.newContext({ ...dev, ...(viewport ? { viewport } : {}) });
    const p2 = await c2.newPage();
    const errs = [];
    p2.on('pageerror', (e) => errs.push(e.message));
    await p2.goto(`${base}/library`);
    await p2.evaluate(
      (rec) =>
        new Promise((resolve, reject) => {
          const rq = indexedDB.open('pianovision', 3);
          rq.onupgradeneeded = () => {
            const d = rq.result;
            if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
          };
          rq.onsuccess = () => {
            const tx = rq.result.transaction('songs', 'readwrite');
            tx.objectStore('songs').put(rec);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          };
          rq.onerror = () => reject(rq.error);
        }),
      record,
    );
    await p2.goto(`${base}/studio/${record.id}`);
    await p2.getByTestId('guitar-view').waitFor({ timeout: 60000 });
    await p2.evaluate(() => window.__pv.getPlayer().seek(3.4));
    await sleep(900);
    const lay = await layoutOf(p2);
    ok(lay.lineGap >= (name.includes('portrait') ? 15 : 12) && lay.kind === (name.includes('portrait') ? 'portrait' : 'side') && lay.guitarX === 0, `${name}: the slim tab’s lines are far enough apart to read, the neck under it`, lay);
    ok((await p2.getByTestId('guitar-source').count()) === 0, `${name}: no Original switch without a recording`);
    const scroll = await p2.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    ok(scroll[0] <= scroll[1], `${name}: no sideways page scroll`, scroll);
    await shot(p2, `${name}-guitar`);
    ok(errs.length === 0, `no page errors (${name})`, errs);
    await c2.close();
  }
  void demoId;
} finally {
  await browser.close();
  await server.close();
}
console.log(`screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
