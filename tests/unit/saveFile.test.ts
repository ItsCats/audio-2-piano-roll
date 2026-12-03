/** Saving files: names copied from web addresses, and the Share sheet on iPhone / iPad. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodePercents } from '../../src/lib/fileNames';
import { safeFileName } from '../../src/lib/export/downloads';
import { titleFromFileName } from '../../src/lib/songs';
import { isAppleTouch, saveBlobAs } from '../../src/lib/saveBlob';
import { useToasts } from '../../src/state/toastStore';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

describe('file names', () => {
  it('decodes a name copied from a web address', () => {
    expect(decodePercents('%5BLive%5D%20Song')).toBe('[Live] Song');
    expect(decodePercents('100% sure')).toBe('100% sure');
    expect(decodePercents('50%%20off %E2%9C%93')).toBe('50% off ✓');
    expect(titleFromFileName('%5BLive%5D%20Song_one.mp3')).toBe('[Live] Song one');
  });
  it('makes names without percent, path or hash characters', () => {
    expect(safeFileName('%5BLive%5D%20Song (hard)')).toBe('[Live] Song (hard)');
    expect(safeFileName('a/b: c#1 100%')).toBe('ab c1 100');
    expect(safeFileName('%%%')).toBe('piano2vision');
  });
});

describe('saveBlobAs', () => {
  const stub = (ua: string, touch: number, share?: (d: ShareData) => Promise<void>) => {
    vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: touch, ...(share ? { share, canShare: () => true } : {}) });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    useToasts.setState({ toasts: [] });
  });
  it('knows an iPhone and an iPad (which says it is a Mac)', () => {
    expect(isAppleTouch({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleTouch({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false);
  });
  it('opens the Share sheet on an iPhone, with the file and its name', async () => {
    const share = vi.fn(async () => {});
    stub(IPHONE, 5, share);
    saveBlobAs(new Blob(['x'], { type: 'audio/midi' }), 'Song (hard).mid');
    await Promise.resolve();
    expect(share).toHaveBeenCalledTimes(1);
    const f = (share.mock.calls[0] as unknown as [ShareData])[0].files![0];
    expect(f.name).toBe('Song (hard).mid');
    expect(f.type).toBe('audio/midi');
  });
  it('offers a Save button when Safari wants a fresh tap, and does nothing more when cancelled', async () => {
    const share = vi.fn(async () => {
      throw Object.assign(new Error('no tap'), { name: 'NotAllowedError' });
    });
    stub(IPHONE, 5, share);
    saveBlobAs(new Blob(['x']), 'Song.wav');
    await vi.waitFor(() => expect(useToasts.getState().toasts).toHaveLength(1));
    const t = useToasts.getState().toasts[0];
    expect(t.actions?.[0].label).toBe('Save');
    share.mockImplementation(async () => {
      throw Object.assign(new Error('cancel'), { name: 'AbortError' });
    });
    await t.actions![0].onClick();
    expect(share).toHaveBeenCalledTimes(2);
  });
});
