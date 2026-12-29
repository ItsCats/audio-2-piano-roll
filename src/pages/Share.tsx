/**
 * A share link, /s/:id: the shared song's sheet music for anyone, phone first. Play it (with the
 * falling notes, if wanted), switch levels, download the PDF, MIDI or MusicXML, or "Open in Studio",
 * which copies the song into the visitor's own library to edit. A removed link says so.
 *
 * It reuses the app's own sheet renderer (lib/sheet/render.ts), falling-notes renderer
 * (lib/render/renderer.ts), player (state/playback.ts) and exporters, without the Studio's store:
 * nothing here is saved unless the visitor presses "Open in Studio".
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Download, Flag, Loader2, Music2, Pause, Pencil, Piano, Play, FileText, FileMusic, Sparkles, FileX } from 'lucide-react';
import { Button, Segmented, cn } from '../components/ui';
import { fetchShare, type ShareFetch } from '../lib/share/api';
import { sharePayloadToSong } from '../lib/share/payload';
import { DIFFICULTIES, type Difficulty, type Song } from '../lib/music/types';
import { buildSheet } from '../lib/sheet';
import { SheetRenderer } from '../lib/sheet/render';
import { getPlayer, releasePianoSamplesIfLight, useAudioStatus } from '../state/playback';
import type { PlaybackController } from '../lib/audio/player';
import { useSettings } from '../state/settingsStore';
import { PianoRollRenderer } from '../lib/render/renderer';
import { downloadBlob, downloadMidi, downloadMusicXml, safeFileName } from '../lib/export/downloads';
import { defaultPaper } from '../lib/sheet/paper';
import { showExportNoticeOnce } from '../lib/exportNotice';
import { countExport } from '../lib/countUse';
import { toast } from '../state/toastStore';
import { levelName, makeThumbnail } from '../lib/songs';
import { newId, saveSong } from '../lib/storage/db';
import { useLibrary } from '../state/libraryStore';
import { ReportDialog } from '../components/share/ReportDialog';

/** The app's player, once this page has used it (Play); null before, so the page loads no piano sounds until then. */
let sharePlayer: PlaybackController | null = null;

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** The sheet music of one level, with a cursor that follows playback; a tap jumps there. */
function ShareSheet({ song, level, scrollRef }: { song: Song; level: Difficulty; scrollRef: React.RefObject<HTMLDivElement | null> }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<SheetRenderer | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [width, setWidth] = useState(0);
  const score = useMemo(() => buildSheet(song, level), [song, level]);

  useEffect(() => {
    const el = hostRef.current!.parentElement!;
    let last = 0;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      // ignore small changes (a scroll bar appearing): the music would be drawn again for nothing
      if (Math.abs(w - last) > 24) setWidth((last = w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!width) return;
    const host = hostRef.current!;
    if (!rendererRef.current) rendererRef.current = new SheetRenderer(host);
    const r = rendererRef.current;
    setStatus('loading');
    r.render(score, { zoom: width < 640 ? 0.75 : 1, linesPerChunk: width < 640 ? 1 : 2, onChunk: () => setStatus('ready') })
      .then((done) => done && setStatus('ready'))
      .catch((e) => {
        console.error(e);
        setStatus('error');
      });
    return () => r.cancel();
  }, [score, width]);
  useEffect(() => () => rendererRef.current?.destroy(), []);

  // cursor; while playing, keep the line that is playing in view
  useEffect(() => {
    let raf = 0;
    let lastLine = -1;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const p = sharePlayer;
      const r = rendererRef.current;
      const cur = cursorRef.current;
      if (!p || !r || !cur) return;
      const c = r.cursorAt(p.getVisualTime());
      if (!c || (!p.isPlaying && p.getVisualTime() <= 0)) {
        cur.style.display = 'none';
        return;
      }
      cur.style.display = 'block';
      cur.style.transform = `translate(${c.x - 1.5}px, ${c.top - 6}px)`;
      cur.style.height = `${c.bottom - c.top + 12}px`;
      const sc = scrollRef.current;
      if (sc && p.isPlaying && c.top !== lastLine) {
        lastLine = c.top;
        const y = hostRef.current!.getBoundingClientRect().top - sc.getBoundingClientRect().top + c.top;
        if (y < sc.clientHeight * 0.1 || y > sc.clientHeight * 0.65) sc.scrollTo({ top: sc.scrollTop + y - sc.clientHeight * 0.25, behavior: 'smooth' });
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [scrollRef]);

  const onClick = (e: React.MouseEvent) => {
    const r = rendererRef.current;
    const p = sharePlayer;
    if (!r || !p) return;
    const rect = hostRef.current!.getBoundingClientRect();
    const t = r.timeAtPoint(e.clientX - rect.left, e.clientY - rect.top);
    if (t !== null) p.seek(Math.max(0, t));
  };

  return (
    <div className="relative" onClick={onClick} data-testid="sheet-music">
      <div ref={hostRef} className="relative" />
      <div ref={cursorRef} className="pointer-events-none absolute top-0 left-0 hidden w-[3px] rounded-full bg-accent-500/80" />
      {status !== 'ready' && (
        <div className={cn('flex flex-col items-center justify-center gap-2 py-16 text-[13px] text-neutral-600', status === 'loading' && 'absolute inset-x-0 top-0')}>
          {status === 'loading' ? (
            <>
              <Loader2 className="animate-spin text-neutral-400" size={22} />
              Writing out the notes…
            </>
          ) : (
            'Couldn’t show the sheet music.'
          )}
        </div>
      )}
    </div>
  );
}

/** Falling notes onto a keyboard (the Studio's renderer, read-only). */
function ShareRoll({ song, level }: { song: Song; level: Difficulty }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<PianoRollRenderer | null>(null);
  const stored = useSettings((s) => s.visual);
  const visual = useMemo(() => (stored.range === 'full' ? { ...stored, range: 'auto' as const } : stored), [stored]);
  const dirty = useRef(true);

  useEffect(() => {
    rendererRef.current = new PianoRollRenderer(canvasRef.current!, visual);
    return () => void (rendererRef.current = null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    rendererRef.current?.setSettings(visual);
    dirty.current = true;
  }, [visual]);
  useEffect(() => {
    const a = song.arrangements[level];
    rendererRef.current?.setNotes(a.notes, a.pedal, song.tempo, song.key);
    dirty.current = true;
  }, [song, level]);
  useEffect(() => {
    const box = boxRef.current!;
    const ro = new ResizeObserver(() => {
      const r = box.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = canvasRef.current;
      if (!c) return;
      c.style.width = `${r.width}px`;
      c.style.height = `${r.height}px`;
      rendererRef.current?.resize(r.width * dpr, r.height * dpr);
      dirty.current = true;
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const r = rendererRef.current;
      if (!r) return;
      const p = sharePlayer;
      const t = p?.getVisualTime() ?? 0;
      if (!p?.isPlaying && !dirty.current && t === last) return;
      last = t;
      dirty.current = false;
      r.render({ time: t, pedalOverride: p?.engine.isPedalDown || undefined });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div ref={boxRef} className="relative h-[min(62dvh,560px)] overflow-hidden rounded-xl bg-ink-950" data-testid="share-roll">
      <canvas ref={canvasRef} className="absolute inset-0" />
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-5 pb-28 sm:px-6">{children}</div>;
}

/** "Made with Piano2Vision" bar at the bottom of the page. */
function PromoBar() {
  return (
    <Link
      to="/"
      className="focus-ring sticky bottom-2 z-20 mx-auto flex w-[calc(100%-2rem)] max-w-3xl items-center gap-2 rounded-2xl border border-ink-700 bg-ink-850/95 px-3 py-2 text-[12.5px] leading-snug text-ink-100 shadow-lg backdrop-blur hover:border-ink-600"
      data-testid="share-promo"
    >
      <img src="/favicon.svg" alt="" className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1">
        Made with <b>Piano2Vision</b> — turn any song into piano sheet music
      </span>
      <Sparkles size={16} className="shrink-0 text-accent-400" />
    </Link>
  );
}

function Gone({ state }: { state: Exclude<ShareFetch, { state: 'ok' }> }) {
  const removed = state.state === 'removed';
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/60 px-6 py-12 text-center" data-testid="share-gone">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-ink-800 text-ink-300">{state.state === 'error' ? <AlertTriangle size={22} /> : <FileX size={22} />}</div>
      <h1 className="text-[18px] font-semibold text-ink-50">
        {removed ? (state.reason === 'copyright' ? 'Removed after a copyright notice' : 'This link was removed') : state.state === 'missing' ? 'This link doesn’t exist' : 'Couldn’t load this link'}
      </h1>
      <p className="max-w-sm text-[13.5px] text-ink-300">
        {removed && state.reason === 'copyright' ? (
          <>
            The sheet music shared here was removed because the copyright owner asked us to. If you shared it and think this is a mistake, see{' '}
            <Link to="/copyright#counter-notice" className="text-accent-400 hover:underline">
              counter-notices
            </Link>
            .
          </>
        ) : removed ? (
          'It broke the site’s terms.'
        ) : state.state === 'missing' ? (
          'It may have been deleted by the person who shared it, or the address is mistyped.'
        ) : (
          state.message
        )}
      </p>
      <Link to="/import" className="focus-ring mt-2 inline-flex h-11 items-center gap-2 rounded-xl bg-accent-500 px-5 text-[15px] font-medium text-[var(--on-accent)] hover:bg-accent-400">
        <Music2 size={17} /> Make sheet music from a song
      </Link>
    </div>
  );
}

export default function SharePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [res, setRes] = useState<ShareFetch | null>(null);
  const [level, setLevel] = useState<Difficulty>('medium');
  const [view, setView] = useState<'sheet' | 'roll'>('sheet');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [busy, setBusy] = useState<'pdf' | 'open' | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const audio = useAudioStatus();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setRes(null);
    void fetchShare(id).then((r) => {
      if (!live) return;
      setRes(r);
      if (r.state === 'ok') setLevel(r.payload.level);
    });
    return () => void (live = false);
  }, [id]);

  const song = useMemo(() => (res?.state === 'ok' ? sharePayloadToSong(res.payload, { id: `share-${id}` }) : null), [res, id]);
  const levels = useMemo(() => (res?.state === 'ok' ? DIFFICULTIES.filter((d) => res.payload.levels[d]) : []), [res]);

  // the page's title (the link preview's is set by the server: netlify/share/core.ts shareHead)
  useEffect(() => {
    if (!song) return;
    const prev = document.title;
    document.title = `${song.title}${song.artist ? ` by ${song.artist}` : ''} – Piano sheet music | Piano2Vision`;
    return () => void (document.title = prev);
  }, [song]);

  // the player: made on the first Play (it starts loading the piano sounds)
  const playerOf = () => (sharePlayer = getPlayer());
  const loaded = useRef<string>('');
  const load = (p: PlaybackController) => {
    if (!song) return;
    const key = `${song.id}:${level}`;
    if (loaded.current === key) return;
    const a = song.arrangements[level];
    const t = loaded.current ? p.getTime() : 0;
    p.pause();
    p.setVoice(null);
    p.setOriginalAudio(null);
    p.setBarAccent(null);
    p.setOptions({ rate: 1, hands: { L: true, R: true }, loop: null, metronome: false, countIn: false });
    p.setSong(a.notes, a.pedal, song.tempo, song.duration);
    p.setNowPlaying(song.title);
    p.seek(Math.min(t, song.duration));
    loaded.current = key;
  };
  useEffect(() => {
    const p = sharePlayer;
    if (p && loaded.current) {
      const was = p.isPlaying;
      load(p);
      if (was) void p.play();
    }
  }, [song, level]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (sharePlayer) {
        sharePlayer.pause();
        sharePlayer = null;
        releasePianoSamplesIfLight();
      }
    },
    [],
  );
  useEffect(() => {
    const timer = window.setInterval(() => {
      const p = sharePlayer;
      if (!p) return;
      setPlaying(p.isPlaying);
      setTime(p.getTime());
    }, 250);
    return () => clearInterval(timer);
  }, []);

  const togglePlay = async () => {
    const p = playerOf();
    load(p);
    if (p.isPlaying) p.pause();
    else {
      if (p.getTime() >= (song?.duration ?? 0) - 0.05) p.seek(0);
      setStarting(true);
      try {
        await p.play();
      } catch (e) {
        toast.error('Couldn’t play', (e as Error).message);
      } finally {
        setStarting(false);
      }
    }
    setPlaying(p.isPlaying);
  };

  const downloadPdf = async () => {
    if (!song) return;
    setBusy('pdf');
    try {
      const { makeSheetPdf } = await import('../lib/sheet/pdf');
      const { blob } = await makeSheetPdf(buildSheet(song, level), { title: song.title, artist: song.artist }, defaultPaper());
      downloadBlob(blob, `${safeFileName(song.title)} (${level}).pdf`);
      countExport('pdf');
      showExportNoticeOnce();
    } catch (e) {
      toast.error('Couldn’t make the PDF', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const download = async (kind: 'midi' | 'xml') => {
    if (!song) return;
    try {
      if (kind === 'midi') await downloadMidi(song, level);
      else await downloadMusicXml(song, level);
      showExportNoticeOnce();
    } catch (e) {
      toast.error('Couldn’t save the file', (e as Error).message);
    }
  };

  const openInStudio = async () => {
    if (res?.state !== 'ok') return;
    setBusy('open');
    try {
      const copy = sharePayloadToSong(res.payload, { id: newId() });
      copy.source = { ...copy.source, url: `${location.origin}/s/${id}` };
      const thumb = makeThumbnail(copy.arrangements.hard.notes, copy.duration);
      if (thumb) copy.thumbnail = thumb;
      await saveSong(copy);
      void useLibrary.getState().refresh();
      toast.success('Added to your library', 'Edit it in the Studio. Your copy stays on this device.');
      navigate(`/studio/${copy.id}?level=${level}`);
    } catch (e) {
      toast.error('Couldn’t add it to your library', (e as Error).message);
      setBusy(null);
    }
  };

  const url = typeof location !== 'undefined' ? `${location.origin}/s/${id}` : '';

  if (!res)
    return (
      <div className="flex h-full items-center justify-center text-ink-300" data-testid="share-loading">
        <Loader2 className="animate-spin" size={22} />
      </div>
    );

  if (res.state !== 'ok' || !song)
    return (
      <div className="h-full overflow-y-auto">
        <Shell>
          <Gone state={res as Exclude<ShareFetch, { state: 'ok' }>} />
        </Shell>
        <PromoBar />
      </div>
    );

  const estimated = res.payload.estimated;
  return (
    <div ref={scrollRef} className="h-full overflow-y-auto" data-testid="share-page">
      <Shell>
        <header className="flex flex-col gap-1">
          <p className="text-[11.5px] font-semibold tracking-[0.12em] text-accent-400 uppercase">Piano sheet music</p>
          <h1 className="text-[24px] leading-tight font-semibold tracking-tight break-words text-ink-50 sm:text-[28px]" data-testid="share-title">
            {song.title}
          </h1>
          {song.artist && <p className="text-[14px] text-ink-300">{song.artist}</p>}
        </header>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="lg"
            variant="secondary"
            icon={starting ? <Loader2 size={18} className="animate-spin" /> : playing ? <Pause size={18} /> : <Play size={18} />}
            onClick={() => void togglePlay()}
            aria-label={playing ? 'Pause' : 'Play'}
            data-testid="share-play"
          >
            {playing ? 'Pause' : 'Play'}
          </Button>
          <span className="font-mono text-[12.5px] text-ink-300 tabular-nums">
            {fmt(time)} / {fmt(song.duration)}
          </span>
          <span className="flex-1" />
          {levels.length > 1 && <Segmented<Difficulty> ariaLabel="Level" value={level} onChange={setLevel} options={levels.map((d) => ({ value: d, label: levelName(d) }))} />}
        </div>
        {audio.error && <p className="text-[12.5px] text-bad">The piano sound couldn’t load: {audio.error}</p>}

        <section className="flex flex-col gap-2 rounded-2xl border border-ink-700 bg-ink-900/60 p-3" aria-label="Edit or download">
          <Button size="lg" variant="primary" icon={busy === 'open' ? <Loader2 size={18} className="animate-spin" /> : <Pencil size={17} />} onClick={() => void openInStudio()} disabled={!!busy} data-testid="share-open-studio">
            Open in Studio to edit
          </Button>
          <div className="grid grid-cols-3 gap-2">
            <Button variant="subtle" icon={busy === 'pdf' ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} className="shrink-0" />} onClick={() => void downloadPdf()} disabled={!!busy} className="px-2" data-testid="share-pdf">
              PDF
            </Button>
            <Button variant="subtle" icon={<Download size={15} className="shrink-0" />} onClick={() => void download('midi')} className="px-2" data-testid="share-midi">
              MIDI
            </Button>
            <Button variant="subtle" icon={<Download size={15} className="shrink-0" />} onClick={() => void download('xml')} className="px-2" data-testid="share-musicxml">
              MusicXML
            </Button>
          </div>
          <p className="text-center text-[11.5px] text-ink-400">“Open in Studio” copies it into your own library on this device, to edit, practice or make a video.</p>
        </section>

        <Segmented<'sheet' | 'roll'>
          ariaLabel="View"
          value={view}
          onChange={setView}
          className="self-start"
          options={[
            { value: 'sheet', label: <span className="flex items-center gap-1.5"><FileMusic size={14} /> Sheet music</span> },
            { value: 'roll', label: <span className="flex items-center gap-1.5"><Piano size={14} /> Falling notes</span> },
          ]}
        />

        {view === 'roll' ? (
          <ShareRoll song={song} level={level} />
        ) : (
          <div className="overflow-hidden rounded-xl bg-white px-1 pt-5 pb-8 text-black shadow-xl sm:px-4">
            <div className="mb-2 px-2 text-center">
              <h2 className="font-serif text-[20px] leading-tight font-semibold break-words text-black sm:text-[24px]">{song.title}</h2>
              {song.artist && <p className="mt-1 font-serif text-[14px] break-words text-neutral-700">{song.artist}</p>}
              <p className="mt-1 text-[11.5px] text-neutral-500">{levelName(level)}</p>
              {estimated && <p className="mt-1 text-[11.5px] text-neutral-500">Written out automatically — may contain mistakes.</p>}
            </div>
            <ShareSheet song={song} level={level} scrollRef={scrollRef} />
          </div>
        )}

        <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-400">
          {res.created > 0 && <span>Shared {new Date(res.created).toLocaleDateString()}</span>}
          <span>Shared by a visitor; not checked by us.</span>
          <span className="flex-1" />
          <button type="button" onClick={() => setReportOpen(true)} className="focus-ring inline-flex items-center gap-1 rounded text-ink-300 hover:text-ink-100" data-testid="share-report">
            <Flag size={13} /> Report
          </button>
          <Link to={`/copyright?link=${encodeURIComponent(url)}#notice`} className="focus-ring rounded text-ink-300 hover:text-ink-100">
            Copyright notice
          </Link>
        </footer>
      </Shell>
      <PromoBar />
      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} id={id} url={url} />
    </div>
  );
}
