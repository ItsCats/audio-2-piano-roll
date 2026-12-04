/**
 * Lock screen / Control Center / headphone buttons (the Media Session API): the song's name, and
 * play, pause and seek that work while the page is in the background. Feature-detected: does
 * nothing where the API is missing.
 * https://developer.mozilla.org/docs/Web/API/Media_Session_API
 */

export interface NowPlaying {
  title: string;
  playing: boolean;
  duration: number;
  position: number;
  rate: number;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (t: number) => void;
  /** the song position right now (for the 10-second skip buttons) */
  now: () => number;
}

interface MediaSessionLike {
  metadata: unknown;
  playbackState: 'none' | 'paused' | 'playing';
  setActionHandler(action: string, handler: ((d: { seekTime?: number; seekOffset?: number }) => void) | null): void;
  setPositionState?(state: { duration: number; position: number; playbackRate: number }): void;
}

function session(): MediaSessionLike | null {
  const nav = (globalThis as { navigator?: { mediaSession?: unknown } }).navigator;
  const s = nav?.mediaSession;
  return s && typeof s === 'object' && 'setActionHandler' in s ? (s as MediaSessionLike) : null;
}

let handlers: Pick<NowPlaying, 'onPlay' | 'onPause' | 'onSeek' | 'now' | 'duration'> | null = null;
let lastTitle: string | null = null;

const SKIP = 10;

export function setMediaSession(np: NowPlaying): void {
  const s = session();
  if (!s) return;
  try {
    if (!handlers) {
      const set = (action: string, fn: (d: { seekTime?: number; seekOffset?: number }) => void) => {
        try {
          s.setActionHandler(action, fn);
        } catch {
          /* this action is not supported here */
        }
      };
      set('play', () => handlers?.onPlay());
      set('pause', () => handlers?.onPause());
      set('seekto', (d) => d.seekTime !== undefined && handlers?.onSeek(d.seekTime));
      set('seekbackward', (d) => handlers?.onSeek(Math.max(0, handlers.now() - (d.seekOffset ?? SKIP))));
      set('seekforward', (d) => handlers?.onSeek(Math.min(handlers.duration, handlers.now() + (d.seekOffset ?? SKIP))));
    }
    handlers = { onPlay: np.onPlay, onPause: np.onPause, onSeek: np.onSeek, now: np.now, duration: np.duration };
    if (np.title !== lastTitle) {
      lastTitle = np.title;
      const MM = (globalThis as { MediaMetadata?: new (init: { title: string; artist?: string }) => unknown }).MediaMetadata;
      s.metadata = MM && np.title ? new MM({ title: np.title, artist: 'Piano2Vision' }) : null;
    }
    s.playbackState = np.playing ? 'playing' : 'paused';
    if (s.setPositionState && np.duration > 0 && np.rate > 0) {
      s.setPositionState({ duration: np.duration, position: Math.max(0, Math.min(np.duration, np.position)), playbackRate: np.rate });
    }
  } catch {
    /* the browser refused a value: the controls just show less */
  }
}

/** Tests: forget what was set. */
export function resetMediaSessionForTests(): void {
  handlers = null;
  lastTitle = null;
}
