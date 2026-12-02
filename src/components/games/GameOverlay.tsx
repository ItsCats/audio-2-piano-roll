/**
 * "Play a game while you wait": a full-screen layer over the import page with two small piano games
 * (Note Hopper, Key Snake), two instruments to just play (a mini piano, a guitar: MiniPiano.tsx,
 * MiniGuitar.tsx) and the import's progress along the top. Loaded only when opened (its own
 * chunk). When the import ends it says so over the game ("Your song is ready" / failed / canceled)
 * and pauses the game; the import page does not jump to the Studio while this is open.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CheckCircle2, ChevronLeft, Hourglass, Pause, Play, Volume2, VolumeX, X, XCircle } from 'lucide-react';
import { useImport } from '../../state/importStore';
import { useSettings } from '../../state/settingsStore';
import { isTouchDevice } from '../../lib/wakeLock';
import { gameFps } from '../../lib/games/loop';
import { createGameSynth, type GameSynth } from '../../lib/games/synth';
import { loadBest, loadSoundOn, saveBest, saveSoundOn, type GameId } from '../../lib/games/offer';
import { Button, cn } from '../ui';
import { Toaster } from '../layout/Toaster';
import { GameStage, type StageHandle, type StageState } from './GameStage';
import { createNoteHopper } from './noteHopperEngine';
import { createKeySnake } from './keySnakeEngine';
import { MiniPiano } from './MiniPiano';
import { MiniGuitar } from './MiniGuitar';
import type { InstrumentId } from '../../lib/games/instruments';
import type { GameEngine, GameInput } from './engine';

type ImportStatus = 'running' | 'done' | 'failed' | 'canceled';

const INSTRUMENTS: Record<InstrumentId, { name: string; blurb: string; touchHint: string; keyHint: string }> = {
  piano: {
    name: 'Mini piano',
    blurb: 'Just play: a little piano with real piano sound. Slide across the keys, or use several fingers.',
    touchHint: 'Tap or slide on the keys',
    keyHint: 'Click, or play with the A–L keys',
  },
  guitar: {
    name: 'Guitar',
    blurb: 'Just play: tap the frets, strum across the strings, or tap a chord. Clean, crunchy or distorted.',
    touchHint: 'Tap a fret or a chord',
    keyHint: 'Click the frets, keys 1–8 for chords',
  },
};

const GAMES: Record<GameId, { name: string; blurb: string; touchHint: string; keyHint: string }> = {
  'note-hopper': {
    name: 'Note Hopper',
    blurb: 'Hop through the gaps between the keys. Every gap plays the next note of a tune.',
    touchHint: 'Tap to hop',
    keyHint: 'Space, ↑ or click to hop',
  },
  'key-snake': {
    name: 'Key Snake',
    blurb: 'Steer a line of notes over the keys and eat the next note of the tune. Don’t hit the edge or yourself.',
    touchHint: 'Swipe or use the arrows to steer',
    keyHint: 'Arrow keys or WASD to steer',
  },
};

const hopperKeys = (e: KeyboardEvent): GameInput | null =>
  e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' ? { kind: 'press' } : null;

const snakeKeys = (e: KeyboardEvent): GameInput | null => {
  switch (e.key) {
    case 'ArrowUp':
    case 'w':
    case 'W':
      return { kind: 'dir', dir: 'up' };
    case 'ArrowDown':
    case 's':
    case 'S':
      return { kind: 'dir', dir: 'down' };
    case 'ArrowLeft':
    case 'a':
    case 'A':
      return { kind: 'dir', dir: 'left' };
    case 'ArrowRight':
    case 'd':
    case 'D':
      return { kind: 'dir', dir: 'right' };
    case ' ':
    case 'Enter':
      return { kind: 'press' };
    default:
      return null;
  }
};

function prefersReducedMotion(): boolean {
  try {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || useSettings.getState().reducedMotion;
  } catch {
    return false;
  }
}

export default function GameOverlay({ jobId, onClose, onOpenSong }: { jobId: number; onClose: () => void; onOpenSong: (songId: string) => void }) {
  const job = useImport((s) => s.job);
  const cancelImport = useImport((s) => s.cancel);
  const status: ImportStatus = !job || job.id !== jobId ? 'canceled' : job.stage === 'done' ? 'done' : job.stage === 'error' ? 'failed' : 'running';
  const [touch] = useState(isTouchDevice);
  const [reducedMotion] = useState(prefersReducedMotion);
  const [game, setGame] = useState<GameId | null>(null);
  const [instrument, setInstrument] = useState<InstrumentId | null>(null);
  const [paused, setPaused] = useState(false);
  const [soundOn, setSoundOn] = useState(loadSoundOn);
  const [stage, setStage] = useState<StageState>({ phase: 'ready', score: 0 });
  const [best, setBest] = useState(0);
  const [newBest, setNewBest] = useState(false);
  // the import may have ended while this layer's code was loading: say so right away
  const [notice, setNotice] = useState<ImportStatus | null>(() => (status === 'running' ? null : status));
  const root = useRef<HTMLDivElement>(null);
  const stageHandle = useRef<StageHandle | null>(null);

  const synth = useRef<GameSynth | null>(null);
  if (!synth.current) synth.current = createGameSynth(!soundOn);
  useEffect(() => {
    const s = synth.current;
    return () => s?.close();
  }, []);

  // the import ended (or was canceled) while playing: say so and pause the game
  const lastStatus = useRef(status);
  useEffect(() => {
    if (status === lastStatus.current) return;
    lastStatus.current = status;
    if (status !== 'running') {
      setNotice(status);
      setPaused(true);
    }
  }, [status]);

  const engine = useMemo<GameEngine | null>(() => {
    if (!game) return null;
    const opts = { synth: synth.current!, reducedMotion };
    return game === 'note-hopper' ? createNoteHopper(opts) : createKeySnake(opts);
  }, [game, reducedMotion]);

  const phaseRef = useRef<StageState['phase']>('ready');
  const pickInstrument = (i: InstrumentId) => {
    synth.current?.unlock();
    setGame(null);
    setPaused(false);
    setInstrument(i);
  };
  const pick = (g: GameId | null) => {
    // picking a game is a tap / click: make the sound ready now, so the first hop doesn't wait for it
    if (g) synth.current?.unlock();
    phaseRef.current = 'ready';
    setInstrument(null);
    setGame(g);
    setStage({ phase: 'ready', score: 0 });
    setPaused(false);
    setNewBest(false);
    if (g) setBest(loadBest(g));
  };

  const onState = useCallback(
    (s: StageState) => {
      // a new run starts unpaused (a pause from a hidden page before it began doesn't carry over)
      if (s.phase === 'playing' && phaseRef.current !== 'playing') setPaused(false);
      phaseRef.current = s.phase;
      setStage(s);
      if (s.phase === 'over' && game) {
        const before = loadBest(game);
        setBest(saveBest(game, s.score));
        setNewBest(s.score > before);
      }
      if (s.phase === 'ready') setNewBest(false);
    },
    [game],
  );

  const playing = stage.phase === 'playing';
  /** a pause only holds a run in progress; the import's notice holds everything */
  const held = (paused && playing) || !!notice;

  // While open, the app underneath is not drawn at all (html.p2v-games-open #root: display none, see
  // index.css): its spinners and progress bars would otherwise keep the compositor redrawing.
  useEffect(() => {
    const el = document.documentElement;
    el.classList.add('p2v-games-open');
    return () => el.classList.remove('p2v-games-open');
  }, []);

  // a hidden page (app switch, locked screen) pauses a run
  useEffect(() => {
    const vis = () => {
      if (document.visibilityState === 'hidden') setPaused(true);
    };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, []);

  // focus: into the layer on open, back where it was on close
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      if (before?.isConnected) before.focus();
      else document.querySelector<HTMLElement>('[data-import-card]')?.focus();
    };
  }, []);
  // a new screen inside the layer: focus its first control
  useEffect(() => {
    const t = setTimeout(() => {
      const el = root.current?.querySelector<HTMLElement>(notice ? '[data-notice-focus]' : game ? '[role="application"]' : instrument ? '[data-instrument] button' : '[data-autofocus]');
      el?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(t);
  }, [game, instrument, notice]);

  const toggleSound = () => {
    const on = !soundOn;
    setSoundOn(on);
    saveSoundOn(on);
    synth.current?.setMuted(!on);
  };

  const togglePause = useCallback(() => {
    if (notice) return;
    setPaused((p) => !p);
  }, [notice]);

  // keys for the layer: Escape pauses a run (or closes), P pauses, Tab stays inside
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (notice) setNotice(null);
        else if (instrument) setInstrument(null);
        else if (game && playing && !paused) setPaused(true);
        else onClose();
      } else if ((e.key === 'p' || e.key === 'P') && game && playing) {
        e.preventDefault();
        togglePause();
      } else if (e.key === 'Tab' && root.current) {
        const els = [...root.current.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')].filter((el) => el.offsetParent !== null);
        if (!els.length) return;
        const first = els[0];
        const lastEl = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [notice, game, instrument, playing, paused, onClose, togglePause]);

  const keepPlaying = () => setNotice(null);
  const songId = status === 'done' ? job?.songId : undefined;
  const info = game ? GAMES[game] : null;
  const inst = instrument ? INSTRUMENTS[instrument] : null;

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={info ? info.name : inst ? inst.name : 'Games'}
      className="animate-fade-in fixed inset-0 z-[58] flex flex-col bg-ink-950"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
        overscrollBehavior: 'contain',
        // no double-tap zoom anywhere on the layer (fast taps just outside the board or a button)
        touchAction: 'manipulation',
      }}
    >
      {/* top bar: back / close, the import's progress, sound and pause */}
      <div className="flex items-center gap-2 border-b border-ink-800 px-2 py-2 sm:px-4">
        {game || instrument ? (
          <IconBtn label="All games" onClick={() => pick(null)}>
            <ChevronLeft size={20} />
          </IconBtn>
        ) : (
          <IconBtn label="Close games" onClick={onClose}>
            <X size={20} />
          </IconBtn>
        )}
        <ImportLine status={status} title={job?.id === jobId ? job.title : ''} progress={job?.id === jobId ? job.progress : null} songId={songId} onOpenSong={onOpenSong} />
        <IconBtn label={soundOn ? 'Turn sound off' : 'Turn sound on'} pressed={!soundOn} onClick={toggleSound}>
          {soundOn ? <Volume2 size={19} /> : <VolumeX size={19} />}
        </IconBtn>
        {game && (
          <IconBtn label={paused ? 'Resume' : 'Pause'} onClick={togglePause} disabled={!playing || !!notice}>
            {paused ? <Play size={19} /> : <Pause size={19} />}
          </IconBtn>
        )}
        {(game || instrument) && (
          <IconBtn label="Close games" onClick={onClose}>
            <X size={20} />
          </IconBtn>
        )}
      </div>

      {inst && instrument ? (
        <div data-instrument className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-2 pb-3 sm:px-6 sm:pb-6" style={{ touchAction: 'pan-y' }}>
          <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
            <h2 className="px-1 pb-2 text-[15px] font-semibold text-ink-50">{inst.name}</h2>
            {instrument === 'piano' ? <MiniPiano muted={!soundOn} touch={touch} held={!!notice} /> : <MiniGuitar muted={!soundOn} touch={touch} held={!!notice} />}
            {!soundOn && <p className="mt-2 text-center text-[12px] text-warn">The sound is off: turn it on at the top.</p>}
          </div>
          {notice && <ImportNotice status={notice} error={job?.id === jobId ? job.error : undefined} songId={songId} onOpenSong={onOpenSong} onBack={onClose} onKeepPlaying={keepPlaying} />}
        </div>
      ) : !game || !engine || !info ? (
        <Picker touch={touch} onPick={pick} onPickInstrument={pickInstrument} />
      ) : (
        // the game: no scrolling, zooming or pinching (taps and swipes are the game's)
        <div
          className="flex min-h-0 flex-1 flex-col px-3 pt-2 pb-3 sm:px-6 sm:pb-6 short-landscape:flex-row short-landscape:items-stretch short-landscape:gap-3 short-landscape:pb-2"
          style={{ touchAction: 'none' }}
        >
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="mx-auto flex w-full max-w-3xl items-baseline justify-between px-1 pb-2 short-landscape:pb-1">
              <h2 className="text-[15px] font-semibold text-ink-50">{info.name}</h2>
              <p className="font-mono text-[13px] text-ink-200">
                <span className="sr-only">Score </span>
                <span className="text-[18px] font-semibold text-ink-50">{stage.score}</span>
                <span className="ml-3 text-ink-300">Best {Math.max(best, stage.score)}</span>
              </p>
            </div>
            <div className="relative mx-auto min-h-0 w-full max-w-3xl flex-1 sm:max-h-[560px]">
              <GameStage
                engine={engine}
                paused={held}
                fps={gameFps(touch, status === 'running')}
                touch={touch}
                swipe={game === 'key-snake'}
                keyInput={game === 'key-snake' ? snakeKeys : hopperKeys}
                onState={onState}
                handle={stageHandle}
                label={`${info.name}. ${touch ? info.touchHint : info.keyHint}.`}
              />
              {stage.phase === 'ready' && !notice && (
                // Note Hopper: below the note's start (about 40% down) and above the keys
                <div className={cn('pointer-events-none absolute inset-x-0 flex justify-center px-4', game === 'note-hopper' ? 'top-[58%]' : 'top-[38%]')}>
                  <p className="rounded-full bg-ink-900/90 px-4 py-2 text-[14px] font-medium text-ink-50 ring-1 ring-ink-600">{touch ? info.touchHint : info.keyHint}</p>
                </div>
              )}
              {stage.phase === 'over' && !notice && (
                <Panel role="status">
                  <p className="text-[13px] font-medium tracking-wide text-ink-300 uppercase">Game over</p>
                  <p className="mt-1 text-[32px] leading-none font-semibold text-ink-50">{stage.score}</p>
                  <p className="mt-2 text-[13px] text-ink-200">{newBest ? 'New best score!' : `Best ${best}`}</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button variant="primary" size="lg" data-notice-focus onClick={() => stageHandle.current?.restart()} icon={<Play size={16} />}>
                      Play again
                    </Button>
                    <Button size="lg" onClick={() => pick(null)}>
                      Other game
                    </Button>
                  </div>
                </Panel>
              )}
              {paused && !notice && playing && (
                <Panel>
                  <p className="text-[17px] font-semibold text-ink-50">Paused</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <Button variant="primary" size="lg" data-notice-focus autoFocus onClick={() => setPaused(false)} icon={<Play size={16} />}>
                      Resume
                    </Button>
                    <Button size="lg" onClick={onClose}>
                      Back to import
                    </Button>
                  </div>
                  {status === 'running' && (
                    <button type="button" onClick={cancelImport} className="focus-ring mt-3 min-h-11 rounded-lg px-3 text-[13px] text-ink-300 underline-offset-2 hover:text-ink-50 hover:underline">
                      Cancel import
                    </button>
                  )}
                </Panel>
              )}
              {notice && <ImportNotice status={notice} error={job?.id === jobId ? job.error : undefined} songId={songId} onOpenSong={onOpenSong} onBack={onClose} onKeepPlaying={keepPlaying} />}
            </div>
          </div>
          {game === 'key-snake' && touch && <DPad onDir={(dir) => stageHandle.current?.input({ kind: 'dir', dir })} />}
        </div>
      )}
      {!game && !instrument && notice && (
        <div className="absolute inset-x-0 top-[61px] bottom-0">
          <ImportNotice status={notice} error={job?.id === jobId ? job.error : undefined} songId={songId} onOpenSong={onOpenSong} onBack={onClose} onKeepPlaying={keepPlaying} />
        </div>
      )}
      {/* the app's toasts (the one under #root isn't drawn while this is open): below the top bar */}
      <Toaster className="top-[calc(env(safe-area-inset-top)+64px)] right-2 sm:right-4" />
    </div>,
    document.body,
  );
}

function IconBtn({ label, onClick, children, pressed, disabled }: { label: string; onClick: () => void; children: React.ReactNode; pressed?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      // a mouse click leaves the focus on the board, so Space hops instead of pressing this again
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="focus-ring flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-200 transition-colors hover:bg-ink-800 hover:text-ink-50 disabled:opacity-35"
      style={{ touchAction: 'manipulation' }}
    >
      {children}
    </button>
  );
}

function Panel({ children, role }: { children: React.ReactNode; role?: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-ink-950/55 p-4">
      <div role={role} className="pointer-events-auto w-full max-w-xs rounded-2xl border border-ink-600 bg-ink-850 p-5 text-center shadow-panel">
        {children}
      </div>
    </div>
  );
}

function ImportLine({ status, title, progress, songId, onOpenSong }: { status: ImportStatus; title: string; progress: number | null; songId?: string; onOpenSong: (id: string) => void }) {
  return (
    // not a live region: the percent changes all the time (the end of the import is announced by the notice over the game)
    <div className="min-w-0 flex-1 px-1">
      {status === 'running' && (
        <>
          <p className="flex items-center gap-1.5 truncate text-[12.5px] text-ink-200">
            {/* still (no spinner): anything moving up here makes the screen redraw beyond the game */}
            <Hourglass size={13} className="shrink-0 text-accent-400" />
            <span className="truncate">Importing{title ? ` “${title}”` : ''}</span>
            {progress !== null && <span className="ml-auto shrink-0 font-mono text-[11.5px] text-ink-300">{Math.round(progress * 100)}%</span>}
          </p>
          <div
            className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-ink-700"
            role="progressbar"
            aria-label="Import progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
          >
            <div
              className="h-full rounded-full bg-accent-500"
              style={{
                width: `${Math.round(Math.max(0.02, progress ?? 0.02) * 100)}%`,
              }}
            />
          </div>
        </>
      )}
      {status === 'done' && (
        <div className="flex items-center gap-2">
          <CheckCircle2 size={15} className="shrink-0 text-ok" />
          {/* on a phone the check mark and the button say it (no room for "Rea…") */}
          <span className={cn('truncate text-[13px] font-medium text-ink-50', songId && 'sr-only sm:not-sr-only')}>Your song is ready</span>
          {songId && (
            <Button size="sm" variant="primary" className="ml-auto shrink-0" onClick={() => onOpenSong(songId)}>
              Open song
            </Button>
          )}
        </div>
      )}
      {status === 'failed' && (
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-bad">
          <XCircle size={15} className="shrink-0" /> The import failed
        </p>
      )}
      {status === 'canceled' && <p className="text-[13px] font-medium text-ink-300">The import was canceled</p>}
    </div>
  );
}

function ImportNotice({
  status,
  error,
  songId,
  onOpenSong,
  onBack,
  onKeepPlaying,
}: {
  status: ImportStatus;
  error?: string;
  songId?: string;
  onOpenSong: (id: string) => void;
  onBack: () => void;
  onKeepPlaying: () => void;
}) {
  return (
    <Panel role="alert">
      {status === 'done' ? (
        <>
          <CheckCircle2 size={28} className="mx-auto text-ok" />
          <p className="mt-2 text-[18px] font-semibold text-ink-50">Your song is ready</p>
          <div className="mt-4 flex flex-col gap-2">
            {songId && (
              <Button variant="primary" size="lg" data-notice-focus onClick={() => onOpenSong(songId)}>
                Open song
              </Button>
            )}
            <Button size="lg" onClick={onKeepPlaying}>
              Keep playing
            </Button>
          </div>
        </>
      ) : (
        <>
          <XCircle size={28} className={cn('mx-auto', status === 'failed' ? 'text-bad' : 'text-ink-300')} />
          <p className="mt-2 text-[18px] font-semibold text-ink-50">{status === 'failed' ? 'The import failed' : 'The import was canceled'}</p>
          {status === 'failed' && error && <p className="mt-2 line-clamp-4 text-[13px] text-ink-200">{error}</p>}
          <div className="mt-4 flex flex-col gap-2">
            <Button variant="primary" size="lg" data-notice-focus onClick={onBack}>
              Back to import
            </Button>
            <Button size="lg" onClick={onKeepPlaying}>
              Keep playing
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}

function Picker({ touch, onPick, onPickInstrument }: { touch: boolean; onPick: (g: GameId) => void; onPickInstrument: (i: InstrumentId) => void }) {
  const ids: GameId[] = ['note-hopper', 'key-snake'];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5" style={{ touchAction: 'pan-y' }}>
      <div className="mx-auto max-w-2xl">
        <h2 className="text-[20px] font-semibold text-ink-50">Play a game while you wait</h2>
        <p className="mt-1 text-[13px] text-ink-300">The import keeps going. We’ll tell you when your song is ready.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {ids.map((id, i) => (
            <button
              key={id}
              type="button"
              data-autofocus={i === 0 ? true : undefined}
              onClick={() => onPick(id)}
              className="focus-ring flex flex-col gap-3 rounded-2xl border border-ink-700 bg-ink-850 p-4 text-left transition-colors hover:border-accent-600 hover:bg-ink-800"
              style={{ touchAction: 'manipulation' }}
            >
              {id === 'note-hopper' ? <HopperIcon /> : <SnakeIcon />}
              <span>
                <span className="block text-[16px] font-semibold text-ink-50">{GAMES[id].name}</span>
                <span className="mt-1 block text-[13px] leading-snug text-ink-200">{GAMES[id].blurb}</span>
                <span className="mt-2 flex items-center justify-between gap-2 text-[12px] text-ink-300">
                  <span>{touch ? GAMES[id].touchHint : GAMES[id].keyHint}</span>
                  <span className="font-mono">Best {loadBest(id)}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
        <h3 className="mt-7 text-[15px] font-semibold text-ink-50">Or just play</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(['piano', 'guitar'] as InstrumentId[]).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onPickInstrument(id)}
              className="focus-ring flex flex-col gap-3 rounded-2xl border border-ink-700 bg-ink-850 p-4 text-left transition-colors hover:border-accent-600 hover:bg-ink-800"
              style={{ touchAction: 'manipulation' }}
            >
              {id === 'piano' ? <PianoIcon /> : <GuitarIcon />}
              <span>
                <span className="block text-[16px] font-semibold text-ink-50">{INSTRUMENTS[id].name}</span>
                <span className="mt-1 block text-[13px] leading-snug text-ink-200">{INSTRUMENTS[id].blurb}</span>
                <span className="mt-2 block text-[12px] text-ink-300">{touch ? INSTRUMENTS[id].touchHint : INSTRUMENTS[id].keyHint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function PianoIcon() {
  return (
    <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="0" y="0" width="64" height="40" rx="8" fill="#0c0c10" />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <rect key={i} x={4 + i * 8} y="6" width="7.2" height="28" rx="1.2" fill={i === 2 ? '#a9bbff' : '#dcdce4'} />
      ))}
      {[0, 1, 3, 4, 5].map((i) => (
        <rect key={`b${i}`} x={9 + i * 8} y="6" width="4.4" height="17" rx="0.8" fill="#15151b" />
      ))}
    </svg>
  );
}

function GuitarIcon() {
  return (
    <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="0" y="0" width="64" height="40" rx="8" fill="#0c0c10" />
      <rect x="6" y="6" width="52" height="28" rx="2" fill="#3a2618" />
      <rect x="10" y="6" width="2.5" height="28" fill="#d8d2c2" />
      {[22, 33, 44, 54].map((x) => (
        <rect key={x} x={x} y="6" width="1" height="28" fill="#9a958a" />
      ))}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect key={`s${i}`} x="6" y={9 + i * 4.4} width="52" height={0.6 + i * 0.25} fill="#e6e2d8" />
      ))}
      <circle cx="38.5" cy="17.8" r="3.2" fill="#6d8cff" />
    </svg>
  );
}

function DPad({ onDir }: { onDir: (d: 'up' | 'down' | 'left' | 'right') => void }) {
  const btn = (d: 'up' | 'down' | 'left' | 'right', icon: React.ReactNode, label: string) => (
    <button
      type="button"
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault();
        onDir(d);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onDir(d);
        }
      }}
      className="focus-ring flex h-14 w-16 items-center justify-center rounded-2xl border border-ink-600 bg-ink-800 text-ink-100 active:bg-accent-700"
      style={{ touchAction: 'none' }}
    >
      {icon}
    </button>
  );
  return (
    <div className="mx-auto mt-3 grid shrink-0 grid-cols-3 gap-1.5 short-landscape:mt-0 short-landscape:self-center" style={{ touchAction: 'none' }}>
      <span />
      {btn('up', <ArrowUp size={22} />, 'Up')}
      <span />
      {btn('left', <ArrowLeft size={22} />, 'Left')}
      {btn('down', <ArrowDown size={22} />, 'Down')}
      {btn('right', <ArrowRight size={22} />, 'Right')}
    </div>
  );
}

/** the game picker's card art: dark in both looks, with the site's green (the games themselves keep their own colors) */
function HopperIcon() {
  return (
    <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="0" y="0" width="64" height="40" rx="8" fill="#0c0c10" />
      <rect x="40" y="0" width="9" height="13" fill="#b4b4c2" />
      <rect x="40" y="12" width="9" height="2" fill="#4fb07d" />
      <rect x="40" y="27" width="9" height="13" fill="#b4b4c2" />
      <rect x="40" y="27" width="9" height="2" fill="#4fb07d" />
      <ellipse cx="20" cy="23" rx="4.6" ry="3.4" transform="rotate(-22 20 23)" fill="#7ccfa0" />
      <path d="M24 22 V11 q1 4 5 5" stroke="#7ccfa0" strokeWidth="1.6" fill="none" />
    </svg>
  );
}

function SnakeIcon() {
  return (
    <svg width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="0" y="0" width="64" height="40" rx="8" fill="#0c0c10" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <rect key={i} x={i * 8} y="0" width="8" height="30" fill={i % 2 ? '#111116' : '#15151b'} />
      ))}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <rect key={`k${i}`} x={i * 8 + 0.5} y="31" width="7" height="9" fill="#dcdce4" />
      ))}
      <rect x="9" y="17" width="6" height="6" rx="2" fill="#2f7a53" />
      <rect x="17" y="17" width="6" height="6" rx="2" fill="#3e9a6a" />
      <rect x="25" y="17" width="6" height="6" rx="2" fill="#4fb07d" />
      <rect x="25" y="9" width="6" height="6" rx="2" fill="#a6e0bf" />
      <ellipse cx="44" cy="12" rx="2.8" ry="2.1" transform="rotate(-22 44 12)" fill="#f5a524" />
      <rect x="46" y="5" width="1.2" height="7" fill="#f5a524" />
    </svg>
  );
}
