// The look being tried out (src/lib/look.ts): off unless ?look=new, remembered, ?look=classic undoes it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.resetModules();
});

describe('site look switch', () => {
  it('is off by default', async () => {
    const m = await import('../../src/lib/look');
    m.applyLookUrlFlag('');
    expect(m.newLookOn()).toBe(false);
  });
  it('?look=new switches it on and is remembered; ?look=classic switches it off', async () => {
    let m = await import('../../src/lib/look');
    m.applyLookUrlFlag('?look=new');
    expect(m.newLookOn()).toBe(true);
    expect(store.get(m.LOOK_KEY)).toBe('new');
    vi.resetModules();
    m = await import('../../src/lib/look');
    expect(m.newLookOn()).toBe(true);
    m.applyLookUrlFlag('?look=classic');
    expect(m.newLookOn()).toBe(false);
    expect(store.has(m.LOOK_KEY)).toBe(false);
  });
});
