/** Web MIDI input: device detection, note on/off and sustain pedal (CC64). */
export interface MidiDevice {
  id: string;
  name: string;
  manufacturer: string;
  state: 'connected' | 'disconnected';
}

export type MidiInputEvent =
  /** `at`: when the key went down (performance.now() clock; MIDI devices only). */
  | { type: 'noteon'; midi: number; velocity: number; device: string; at?: number }
  | { type: 'noteoff'; midi: number; device: string }
  | { type: 'pedal'; down: boolean; device: string };

type Listener = (e: MidiInputEvent) => void;

export const midiSupported = (): boolean => typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;

/** When a MIDI message arrived: its time stamp, unless missing or off the page's clock. */
function arrivedAt(stamp: number | undefined): number {
  const now = performance.now();
  return typeof stamp === 'number' && Number.isFinite(stamp) && stamp > 0 && Math.abs(now - stamp) < 2000 ? stamp : now;
}

/** iPhone, iPod or iPad (an iPad's Safari says it is a Mac, but has a touch screen): every browser there is Safari underneath. */
function appleTouch(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined): boolean {
  if (!nav) return false;
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1);
}

/**
 * What to say when this browser can't connect a MIDI keyboard. On iPhone and iPad no browser can
 * (they all run on Safari's engine, which has no Web MIDI), so "use Chrome" would be wrong there.
 */
export function noMidiMessage(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): string {
  if (appleTouch(nav)) return 'iPhone and iPad browsers can’t connect a MIDI keyboard. Tap the on-screen keys under the falling notes instead, or use a computer with Chrome, Edge or Firefox.';
  return 'This browser can’t connect a MIDI keyboard. Use Chrome, Edge or Firefox, or play the on-screen keys or your computer keyboard.';
}

class MidiInputManager {
  private access: MIDIAccess | null = null;
  private listeners = new Set<Listener>();
  private deviceListeners = new Set<(d: MidiDevice[]) => void>();
  devices: MidiDevice[] = [];
  error: string | null = null;
  /**
   * The app doesn't sound the keys of MIDI devices (writing music from a keyboard that makes its own
   * sound). Notes from the computer keyboard still sound.
   */
  muteSound = false;

  async enable(): Promise<MidiDevice[]> {
    if (!midiSupported()) throw new Error(noMidiMessage());
    if (!this.access) {
      try {
        this.access = await navigator.requestMIDIAccess({ sysex: false });
      } catch (e) {
        this.error = (e as Error).message;
        throw new Error(`MIDI access was denied: ${(e as Error).message}`);
      }
      this.access.onstatechange = () => this.refresh();
    }
    this.refresh();
    return this.devices;
  }

  get enabled(): boolean {
    return this.access !== null;
  }

  private refresh() {
    if (!this.access) return;
    this.devices = [];
    this.access.inputs.forEach((input) => {
      input.onmidimessage = (msg) => this.handle(msg, input.name ?? input.id);
      this.devices.push({
        id: input.id,
        name: input.name ?? 'MIDI device',
        manufacturer: input.manufacturer ?? '',
        state: input.state,
      });
    });
    for (const l of this.deviceListeners) l(this.devices);
  }

  private handle(msg: MIDIMessageEvent, device: string) {
    const d = msg.data;
    if (!d || d.length < 2) return;
    const status = d[0] & 0xf0;
    const a = d[1];
    const b = d.length > 2 ? d[2] : 0;
    let ev: MidiInputEvent | null = null;
    if (status === 0x90 && b > 0) ev = { type: 'noteon', midi: a, velocity: b / 127, device, at: arrivedAt(msg.timeStamp) };
    else if (status === 0x80 || (status === 0x90 && b === 0)) ev = { type: 'noteoff', midi: a, device };
    else if (status === 0xb0 && a === 64) ev = { type: 'pedal', down: b >= 64, device };
    if (ev) for (const l of this.listeners) l(ev);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  onDevices(l: (d: MidiDevice[]) => void): () => void {
    this.deviceListeners.add(l);
    return () => this.deviceListeners.delete(l);
  }
  /** Inject events from the on-screen / computer keyboard so practice works without hardware. */
  emit(e: MidiInputEvent) {
    for (const l of this.listeners) l(e);
  }
}

export const midiInput = new MidiInputManager();

/** Computer keyboard → MIDI (two rows like a piano: A W S E D F T G Y H U J K O L P ;). */
export const QWERTY_MAP: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
  KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
};
