import { describe, expect, it } from 'vitest';
import { noMidiMessage } from '../../src/lib/midiInput/webmidi';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

describe('noMidiMessage', () => {
  it('on iPhone (any browser) does not send people to Chrome on the phone', () => {
    const m = noMidiMessage({ userAgent: IPHONE, maxTouchPoints: 5 });
    expect(m).toMatch(/iPhone and iPad/);
    expect(m).toMatch(/on-screen keys/);
    expect(m).not.toMatch(/^Use Chrome/);
  });
  it('treats an iPad in desktop mode (a Mac with touch) as an iPad', () => {
    expect(noMidiMessage({ userAgent: MAC_SAFARI, maxTouchPoints: 5 })).toMatch(/iPhone and iPad/);
  });
  it('on a Mac without MIDI suggests another browser and the on-screen or computer keys', () => {
    const m = noMidiMessage({ userAgent: MAC_SAFARI, maxTouchPoints: 0 });
    expect(m).toMatch(/Chrome, Edge or Firefox/);
    expect(m).toMatch(/computer keyboard/);
  });
});
