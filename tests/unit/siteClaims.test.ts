/**
 * Claims on the site that once went stale (Q1 of the improvement proposals): each is checked against
 * the measurement or the code it describes, so they can't drift apart again unnoticed.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SHEET_READER } from '../../src/lib/accuracyStats';
import { LANDING_PAGES } from '../../src/seo/catalog';
import { EXPORT_PRESETS } from '../../src/lib/export/types';

const allText = JSON.stringify(LANDING_PAGES) + JSON.stringify(SHEET_READER);
const accuracyPage = readFileSync(new URL('../../src/pages/Accuracy.tsx', import.meta.url), 'utf8');
const readerTips = readFileSync(new URL('../../src/components/studio/SheetReaderNotice.tsx', import.meta.url), 'utf8');

describe('site claims', () => {
  it('the Accurate reader’s speed matches the measured 32–73 s per page', () => {
    expect(SHEET_READER.speed).toMatch(/32–73 seconds per page/);
    expect(allText).not.toMatch(/10–30 seconds per page/);
  });
  it('tempo marks on the page are read (tempoOcr.ts, pageTempo.ts), so nothing says they are not', () => {
    expect(allText).not.toMatch(/tempo words[^.]*(are )?not read/i);
    expect(readerTips).not.toMatch(/not tempo marks/);
  });
  it('no tip points to options the default engines don’t offer', () => {
    // the piano-model blend is not offered with the band model (Full song’s default)
    expect(accuracyPage).not.toMatch(/For instrumental band songs, “Full song” with “Add the high-accuracy piano model”/);
    // the piano models and the band model keep no data to re-detect from
    expect(accuracyPage).not.toMatch(/Tweak detection/);
  });
  it('the docs give the export presets’ real frame rate', () => {
    const doc = readFileSync(new URL('../../docs/VIDEO_EXPORT.md', import.meta.url), 'utf8');
    const yt = EXPORT_PRESETS.find((p) => p.id === 'youtube')!;
    expect(doc).toContain(`**YouTube Ready** (16:9, 1080p, ${yt.patch.fps} fps`);
  });
});
