/** The finished song on a page written for search (QuickTool.tsx): the file the page is about first, the others next to it. */
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Download, Film, Info, Loader2, RotateCcw } from 'lucide-react';
import { Button, ProgressBar, Segmented } from '../ui';
import { getSong } from '../../lib/storage/db';
import type { Difficulty, Song } from '../../lib/music/types';
import { downloadBlob, downloadMidi, downloadMusicXml, safeFileName } from '../../lib/export/downloads';
import { DEFAULT_EXPORT } from '../../lib/export/types';
import { exportVideo, webCodecsAvailable, type ExportProgress, type ExportResult } from '../../lib/export/videoExport';
import { countExport } from '../../lib/countUse';
import { showExportNoticeOnce } from '../../lib/exportNotice';
import { activePart } from '../../lib/guitar/sanitize';
import { holdReload } from '../../lib/newVersion';
import { useSettings } from '../../state/settingsStore';
import type { QuickToolKind } from '../../seo/types';

type FileKind = 'midi' | 'pdf' | 'musicxml' | 'tab' | 'video';
const NAMES: Record<FileKind, string> = { midi: 'MIDI', pdf: 'sheet music (PDF)', musicxml: 'MusicXML', tab: 'tab (MusicXML)', video: 'video' };
/** the file each page is about (null: the piano roll itself, in the Studio) */
const MAIN: Record<QuickToolKind, FileKind | null> = { midi: 'midi', 'score-midi': 'midi', sheet: 'pdf', tab: 'tab', video: 'video', 'midi-video': 'video', roll: null };

const minutes = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** The falling-notes video: starts by itself where the browser allows it, then offers the file. */
function VideoMaker({ song, level }: { song: Song; level: Difficulty }) {
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<{ r: ExportResult; url: string; level: Difficulty } | null>(null);
  const [error, setError] = useState('');
  const run = useRef<AbortController | null>(null);
  const kept = useRef<{ r: ExportResult; url: string } | null>(null);
  const drop = () => {
    const k = kept.current;
    kept.current = null;
    if (!k) return;
    URL.revokeObjectURL(k.url);
    // a download of it may still be reading the file
    setTimeout(() => void k.r.discard().catch(() => {}), 120_000);
  };
  const make = () => {
    run.current?.abort();
    drop();
    setResult(null);
    setError('');
    const ac = new AbortController();
    run.current = ac;
    setProgress({ phase: 'preparing', fraction: 0 });
    const { visual, audio } = useSettings.getState();
    exportVideo({ song, difficulty: level, visual, audio, settings: { ...DEFAULT_EXPORT }, loop: null, signal: ac.signal, onProgress: (p) => run.current === ac && setProgress(p) }).then(
      (r) => {
        if (run.current !== ac) return void r.discard().catch(() => {});
        run.current = null;
        kept.current = { r, url: URL.createObjectURL(r.blob) };
        setResult({ ...kept.current, level });
        setProgress(null);
      },
      (e: Error) => {
        if (run.current !== ac) return;
        run.current = null;
        setProgress(null);
        if (e.name !== 'AbortError') setError(e.message);
      },
    );
  };
  const stop = () => {
    run.current?.abort();
    run.current = null;
    setProgress(null);
  };
  useEffect(() => {
    // the real-time recorder (no WebCodecs) needs a tap to make sound
    if (webCodecsAvailable()) make();
    return () => {
      run.current?.abort();
      run.current = null;
      drop();
    };
  }, [level]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = progress !== null;
  useEffect(() => (busy ? holdReload(() => 'A video is being made.') : undefined), [busy]);

  if (progress)
    return (
      <div className="flex flex-col gap-2" data-testid="quick-video-progress">
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-[14px] text-ink-100">
            <Loader2 size={15} className="animate-spin text-accent-400" /> Making your video… {Math.round(progress.fraction * 100)}%
          </p>
          <Button size="sm" variant="ghost" onClick={stop}>
            Cancel
          </Button>
        </div>
        <ProgressBar value={progress.fraction} />
        <p className="text-[12.5px] text-ink-300">Keep this page open. A long song takes a few minutes.</p>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p className="text-[13.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {result && <video src={result.url} controls playsInline className="max-h-[50vh] w-full rounded-xl bg-black" aria-label="Your video" />}
      <div className="flex flex-wrap gap-2">
        {result ? (
          <Button
            variant="primary"
            size="lg"
            icon={<Download size={17} />}
            onClick={() => {
              downloadBlob(result.r.blob, `${safeFileName(song.title)} - ${result.level} - ${result.r.width}x${result.r.height}.${result.r.extension}`);
              countExport('video');
              showExportNoticeOnce();
            }}
          >
            Download video ({result.r.extension.toUpperCase()}, {(result.r.blob.size / 1024 / 1024).toFixed(1)} MB)
          </Button>
        ) : (
          <Button variant="primary" size="lg" icon={<Film size={17} />} onClick={make}>
            Make the video
          </Button>
        )}
      </div>
    </div>
  );
}

export function QuickResult({ songId, kind, warnings, onAgain, onOpen }: { songId: string; kind: QuickToolKind; warnings: string[]; onAgain: () => void; onOpen: () => void }) {
  const [song, setSong] = useState<Song | null>(null);
  const [error, setError] = useState('');
  const [level, setLevel] = useState<Difficulty>('hard');
  const [busy, setBusy] = useState<FileKind | null>(null);
  useEffect(() => {
    let alive = true;
    getSong(songId).then(
      (s) => alive && (s ? setSong(s) : setError('The song could not be opened.')),
      () => alive && setError('The song could not be opened.'),
    );
    return () => void (alive = false);
  }, [songId]);
  if (!song) return error ? <p className="text-[13.5px] text-bad" role="alert">{error}</p> : <p className="text-[14px] text-ink-200">Almost ready…</p>;

  const part = activePart(song.guitar);
  // a file with no guitar part on the tab page (a MIDI file): its MIDI instead
  const main = MAIN[kind] === 'tab' && !part ? 'midi' : MAIN[kind];
  const save = async (f: FileKind) => {
    setBusy(f);
    setError('');
    try {
      if (f === 'midi') await downloadMidi(song, level);
      else if (f === 'musicxml') await downloadMusicXml(song, level);
      else if (f === 'pdf') {
        const [{ buildSheet }, { makeSheetPdf }, { defaultPaper }] = await Promise.all([import('../../lib/sheet'), import('../../lib/sheet/pdf'), import('../../lib/sheet/paper')]);
        const { blob } = await makeSheetPdf(buildSheet(song, level), { title: song.title || 'Untitled', artist: song.artist }, defaultPaper());
        downloadBlob(blob, `${safeFileName(song.title)} (${level}).pdf`);
        countExport('pdf');
      } else if (f === 'tab' && part) {
        const [{ guitarTabMusicXml }, { songSheetTempo }] = await Promise.all([import('../../lib/guitar/tabMusicXml'), import('../../lib/sheet')]);
        const xml = guitarTabMusicXml({ ...song, tempo: songSheetTempo(song) }, part, { title: song.title, artist: song.artist });
        downloadBlob(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${safeFileName(song.title)} (guitar tab).musicxml`);
        countExport('tab');
      }
      showExportNoticeOnce();
    } catch (e) {
      setError(`Couldn’t make the file: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const others = (part ? [] : (['midi', 'pdf', 'musicxml'] as FileKind[])).filter((f) => f !== main);
  const studio = part ? 'Open in Guitar Studio' : main === null ? 'Open the piano roll' : 'Watch and edit it in the Studio';
  return (
    <div className="flex flex-col gap-4" data-testid="quick-result">
      <div>
        <p className="flex items-center gap-2 text-[16px] font-semibold text-ink-50">
          <CheckCircle2 size={18} className="shrink-0 text-ok" /> <span className="min-w-0 truncate">{song.title || 'Your song'} is ready</span>
        </p>
        <p className="mt-1 text-[13px] text-ink-300">
          {part ? part.notes.length : song.arrangements[level].notes.length} notes · {minutes(song.duration)} · saved in <b className="font-medium text-ink-200">My Library</b> on this device
        </p>
      </div>
      {!part && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-[13.5px] font-medium text-ink-100">Version</span>
          <Segmented<Difficulty>
            ariaLabel="Version"
            value={level}
            onChange={setLevel}
            options={[
              { value: 'hard', label: 'Full' },
              { value: 'medium', label: 'Medium' },
              { value: 'easy', label: 'Easy' },
            ]}
          />
        </div>
      )}
      {main === 'video' && <VideoMaker song={song} level={level} />}
      {(main === null || main !== 'video') && (
        <div className="flex flex-wrap gap-2">
          {main === null ? (
            <Button variant="primary" size="lg" icon={<ArrowRight size={17} />} onClick={onOpen}>
              {studio}
            </Button>
          ) : (
            <Button variant="primary" size="lg" icon={busy === main ? <Loader2 size={17} className="animate-spin" /> : <Download size={17} />} disabled={!!busy} onClick={() => void save(main)}>
              Download {NAMES[main]}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p className="text-[13.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {others.map((f) => (
          <Button key={f} variant="subtle" icon={busy === f ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} disabled={!!busy} onClick={() => void save(f)}>
            Download {NAMES[f]}
          </Button>
        ))}
        {main !== null && (
          <Button variant="subtle" icon={<ArrowRight size={15} />} onClick={onOpen}>
            {studio}
          </Button>
        )}
        <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={onAgain}>
          Convert another
        </Button>
      </div>
      <ul className="flex flex-col gap-1">
        {[...(song.source.kind === 'midi' || (song.source.kind === 'score' && !song.source.reader) ? [] : ['The notes are a best guess. Listen to it in the Studio and fix anything that sounds wrong.']), ...warnings].map((w) => (
          <li key={w} className="flex gap-2 text-[12.5px] text-ink-300">
            <Info size={14} className="mt-0.5 shrink-0 text-accent-400" /> {w}
          </li>
        ))}
      </ul>
    </div>
  );
}
