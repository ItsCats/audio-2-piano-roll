import { say } from '../i18n';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Film,
  Download,
  PencilRuler,
  PanelRightClose,
  PanelRightOpen,
  Palette,
  Type,
  SlidersHorizontal,
  Target,
  ListMusic,
  Loader2,
  Music2,
  FileAudio,
  FileJson,
  ChevronDown,
  Sparkles,
  Library,
  AlertTriangle,
  Piano,
  FileMusic,
  FileText,
  Guitar,
  Maximize,
  X,
  Image as ImageIcon,
  Link2,
} from 'lucide-react';
import { useStudio, currentArrangement } from '../state/studioStore';
import { notesFrom } from '../state/editPoint';
import { useSettings } from '../state/settingsStore';
import { useTransport } from '../state/transportStore';
import { ensurePianoSamples, getPlayer, releasePianoSamplesIfLight } from '../state/playback';
import { attachInput } from '../state/practiceRuntime';
import { PianoRollView } from '../components/studio/PianoRollView';
import { Transport } from '../components/studio/Transport';
import { EditToolbar } from '../components/studio/EditToolbar';
import { SheetReaderBadge, SheetReaderNotice, readFromSheet } from '../components/studio/SheetReaderNotice';
import { ExportVideoDialog } from '../components/studio/ExportVideoDialog';
import { ThumbnailDialog } from '../components/studio/ThumbnailDialog';
import { AnalyzeAgainDialog } from '../components/studio/AnalyzeAgainDialog';
import { SheetPdfDialog } from '../components/studio/SheetPdfDialog';
import { ShareDialog } from '../components/studio/ShareDialog';
import { FullscreenStage } from '../components/studio/FullscreenStage';
import { isFullscreenKey, isStageFullscreen, toggleStageFullscreen } from '../state/fullscreenStore';
import { LookPanel } from '../components/studio/panels/LookPanel';
import { LabelsPanel } from '../components/studio/panels/LabelsPanel';
import { SoundPanel } from '../components/studio/panels/SoundPanel';
import { PracticePanel } from '../components/studio/panels/PracticePanel';
import { ArrangementPanel } from '../components/studio/panels/ArrangementPanel';
import { Badge, Button, EmptyState, IconButton, Modal, ProgressBar, Segmented, cn } from '../components/ui';
import { getAudio, getGuitarTrack } from '../lib/storage/db';
import { downloadBlob, downloadMidi, downloadMusicXml, exportProject, renderWav, safeFileName } from '../lib/export/downloads';
import { showExportNoticeOnce } from '../lib/exportNotice';
import { countExport } from '../lib/countUse';
import { midiInput, QWERTY_MAP } from '../lib/midiInput/webmidi';
import type { Difficulty, TempoInfo } from '../lib/music/types';
import { toast } from '../state/toastStore';
import { OPEN_TEMPO_EVENT } from '../state/tempoUi';
import { useImport } from '../state/importStore';
import { arrowSeekDelta, shouldHandleGlobalKey } from '../state/studioKeys';
import { sheetActionHandler, sheetKeyAction } from '../state/sheetKeys';
import { buildSheet } from '../lib/sheet';
import { useSheetDockLayout, useSheetUi } from '../state/sheetUi';
import { useGuitarUi } from '../state/guitarUi';
import { activePart, hasGuitarPart as songHasGuitarPart } from '../lib/guitar/sanitize';
import type { Note, Song } from '../lib/music/types';
import type { GuitarStudioVoice } from '../components/studio/guitar/guitarStudio';

type PanelTab = 'look' | 'labels' | 'sound' | 'practice' | 'arrangement' | 'guitar';

// the Guitar view, its panel tab and its sound load only for songs with a guitar part
const loadGuitar = () => import('../components/studio/guitar/guitarStudio');
const GuitarView = lazy(() => loadGuitar().then((m) => ({ default: m.GuitarView })));
const GuitarPanel = lazy(() => loadGuitar().then((m) => ({ default: m.GuitarPanel })));
const GuitarSoundPanel = lazy(() => loadGuitar().then((m) => ({ default: m.GuitarSoundPanel })));
const GuitarSongPanel = lazy(() => loadGuitar().then((m) => ({ default: m.GuitarSongPanel })));

/** The Guitar view is showing: the song has a guitar part and the view is picked. */
const guitarShown = (song: Song | null | undefined, view: boolean): boolean => view && songHasGuitarPart(song);

// the sheet-music view and its notation library load only when they are wanted
const loadSheetView = () => import('../components/studio/SheetMusicView');
const SheetMusicView = lazy(() => loadSheetView().then((m) => ({ default: m.SheetMusicView })));
const SheetEditBar = lazy(() => import('../components/studio/sheet/SheetEditBar').then((m) => ({ default: m.SheetEditBar })));
const SheetPianoStrip = lazy(() => import('../components/studio/sheet/SheetPiano').then((m) => ({ default: m.SheetPianoStrip })));
let warmed = false;
/**
 * Starts loading the notation code when the switch is approached, so the sheet shows sooner. Not
 * while music plays (evaluating the library blocks the page for a moment, which would make the
 * falling notes stutter), and only when the browser is idle.
 */
const warmSheet = () => {
  if (warmed || getPlayer().isPlaying || useSettings.getState().sheet.view === 'sheet') return;
  warmed = true;
  const go = () =>
    void loadSheetView()
      .then((m) => m.warmNotation())
      .catch(() => (warmed = false));
  const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(go, { timeout: 1500 });
  else setTimeout(go, 200);
};

/**
 * "Piano roll / Sheet music" switch (words on wide screens, icons with tooltips otherwise), with
 * "Guitar" as a third choice for songs that have a guitar part.
 */
function ViewSwitch({ className }: { className?: string }) {
  const view = useSettings((s) => s.sheet.view);
  const setSheet = useSettings((s) => s.setSheet);
  const hasGuitar = useStudio((s) => songHasGuitarPart(s.song));
  const guitarView = useGuitarUi((s) => s.view);
  const setGuitar = useGuitarUi((s) => s.set);
  const option = <V extends string>(value: V, label: string, Icon: typeof Piano) => ({
    value,
    title: label,
    label: (
      <span className="flex items-center gap-1.5">
        <Icon size={15} />
        <span className="hidden 2xl:inline">{label}</span>
      </span>
    ),
  });
  return (
    // start loading the notation library as soon as the switch is approached
    <span className={cn('shrink-0', className)} onPointerOver={(e) => e.pointerType !== 'touch' && warmSheet()} onFocus={warmSheet}>
      {hasGuitar ? (
        <Segmented<'roll' | 'sheet' | 'guitar'>
          ariaLabel="View"
          value={guitarView ? 'guitar' : view}
          onChange={(v) => {
            if (v === 'guitar') {
              useStudio.getState().setEditMode(false);
              setGuitar({ view: true });
            } else {
              setGuitar({ view: false });
              setSheet({ view: v });
            }
          }}
          options={[option('roll', 'Piano roll', Piano), option('sheet', 'Sheet music', FileMusic), option('guitar', 'Guitar', Guitar)]}
        />
      ) : (
        <Segmented<'roll' | 'sheet'>
          ariaLabel="View"
          value={view}
          onChange={(v) => setSheet({ view: v })}
          options={[option('roll', 'Piano roll', Piano), option('sheet', 'Sheet music', FileMusic)]}
        />
      )}
    </span>
  );
}

/**
 * `tabNote`: the Guitar view is showing: the menu says these exports don't come from the tab ('heard': a
 * guitar part found in a recording; 'from-piano': one made from the song's piano notes).
 */
function ExportMenu({ onVideo, onThumbnail, onSheetPdf, onShare, tabNote = false }: { onVideo: () => void; onThumbnail: () => void; onSheetPdf: () => void; onShare: () => void; tabNote?: 'heard' | 'from-piano' | false }) {
  const [open, setOpen] = useState(false);
  const [wav, setWav] = useState<{ progress: number; abort: AbortController } | null>(null);
  const song = useStudio((s) => s.song)!;
  const difficulty = useStudio((s) => s.difficulty);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const exportMusicXml = async () => {
    setOpen(false);
    try {
      await downloadMusicXml(song, difficulty);
      showExportNoticeOnce();
      toast.success('MusicXML saved', 'Opens in MuseScore, Sibelius and Finale');
    } catch (e) {
      toast.error('Couldn’t save the MusicXML', (e as Error).message);
    }
  };
  // the guitar part as MusicXML tab (lib/guitar/tabMusicXml.ts, loaded on use)
  const guitarPart = activePart(song.guitar);
  const exportTab = async () => {
    setOpen(false);
    if (!guitarPart) return;
    try {
      const { guitarTabMusicXml } = await import('../lib/guitar/tabMusicXml');
      const { songSheetTempo } = await import('../lib/sheet');
      const xml = guitarTabMusicXml({ ...song, tempo: songSheetTempo(song) }, guitarPart, { title: song.title, artist: song.artist });
      downloadBlob(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${safeFileName(song.title)} (guitar tab).musicxml`);
      countExport('tab');
      showExportNoticeOnce();
      toast.success('Guitar tab saved', 'Opens in MuseScore, Guitar Pro and other tab programs, with every note on its string and fret.');
    } catch (e) {
      toast.error('Couldn’t save the guitar tab', (e as Error).message);
    }
  };
  const exportWav = async () => {
    setOpen(false);
    const abort = new AbortController();
    setWav({ progress: 0, abort });
    try {
      const blob = await renderWav(song, difficulty, useSettings.getState().audio, {
        rate: useTransport.getState().rate,
        signal: abort.signal,
        onProgress: (progress) => setWav((w) => (w ? { ...w, progress } : w)),
      });
      downloadBlob(blob, `${safeFileName(song.title)} (${difficulty}).wav`);
      countExport('wav');
      showExportNoticeOnce();
      toast.success('WAV exported', `${(blob.size / 1024 / 1024).toFixed(1)} MB`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error('Audio export failed', (e as Error).message);
    } finally {
      setWav(null);
    }
  };
  return (
    <div className="relative" ref={ref}>
      <Button size="sm" variant="subtle" icon={<Download size={15} />} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Export">
        <span className="hidden sm:inline">Export</span> <ChevronDown size={14} />
      </Button>
      {open && (
        <div className="panel absolute top-10 right-0 z-30 w-60 p-1.5" role="menu">
          {tabNote && (
            <p className="px-2.5 pt-1 pb-1.5 text-[11.5px] text-ink-400" data-testid="export-tab-note">
              {tabNote === 'heard'
                ? '“Guitar tab” is your tab. The others are made from the song’s note list: fixed notes in the tab? Use “Update exports from the tab” in the Guitar tab first.'
                : '“Guitar tab” is your tab. The others use the piano notes.'}
            </p>
          )}
          {[
            { icon: Link2, label: `Share sheet music link (${difficulty})…`, onClick: () => { setOpen(false); onShare(); } },
            { icon: Film, label: 'Video (MP4 / WebM)…', onClick: () => { setOpen(false); onVideo(); } },
            { icon: ImageIcon, label: 'Thumbnail (JPEG)…', onClick: () => { setOpen(false); onThumbnail(); } },
            { icon: Music2, label: `MIDI file (${difficulty})`, onClick: () => { setOpen(false); void downloadMidi(song, difficulty).catch((e) => console.error(e)); showExportNoticeOnce(); } },
            { icon: FileText, label: `Sheet music PDF (${difficulty})…`, onClick: () => { setOpen(false); onSheetPdf(); } },
            { icon: FileMusic, label: `MusicXML (${difficulty})`, onClick: () => void exportMusicXml() },
            { icon: FileAudio, label: `Audio WAV (${difficulty})`, onClick: () => void exportWav() },
            ...(guitarPart ? [{ icon: Guitar, label: 'Guitar tab (MusicXML)', onClick: () => void exportTab() }] : []),
            { icon: FileJson, label: 'Project file (.json)', onClick: () => { setOpen(false); exportProject(song); } },
          ].map((item) => (
            <button key={item.label} role="menuitem" onClick={item.onClick} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-ink-100 hover:bg-ink-700">
              <item.icon size={15} className="text-ink-300" /> {item.label}
            </button>
          ))}
        </div>
      )}
      <Modal open={!!wav} onClose={() => wav?.abort.abort()} title="Rendering audio">
        <div className="flex flex-col gap-3 p-5">
          <p className="text-[13px] text-ink-300">Rendering the piano offline with your current sound settings…</p>
          <ProgressBar value={wav?.progress ?? 0} />
          <Button size="sm" variant="ghost" className="self-start" onClick={() => wav?.abort.abort()}>
            Cancel
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/**
 * A modal dialog (Help, Export video, PDF …) or a menu is open: the page's shortcuts stay off, so
 * keys meant for it never edit or play the song behind it (a dialog handles its own keys).
 */
function overlayOpen(): boolean {
  for (const el of document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="menu"]')) {
    if (el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden') return true;
  }
  return false;
}

function useStudioKeyboard(computerKeys: boolean) {
  const octave = useRef(0);
  useEffect(() => {
    // key → the note it started (an octave change while it is held must not change its note-off)
    const down = new Map<string, number>();
    const onKey = (e: KeyboardEvent) => {
      if (!shouldHandleGlobalKey(e) || overlayOpen()) return;
      const st = useStudio.getState();
      const player = getPlayer();
      const mod = e.ctrlKey || e.metaKey;
      // the sheet in Edit mode has its own keys (state/sheetKeys.ts); Space, F, E and Home stay
      const sheetHandler = sheetActionHandler();
      if (st.editMode && sheetHandler && useSettings.getState().sheet.view === 'sheet') {
        const a = sheetKeyAction(
          e,
          st.selection.size > 0 || !!st.markSel,
          !!(document.activeElement as HTMLElement | null)?.closest?.('[data-testid="sheet-scroll"]'),
          useSheetUi.getState().addMode,
          !!useSheetUi.getState().barSel && useSheetUi.getState().barSel!.key === `${st.song?.id}:${st.difficulty}`,
        );
        if (a) {
          e.preventDefault();
          sheetHandler(a);
          return;
        }
      }
      if (computerKeys && !st.editMode && !mod) {
        if (e.code in QWERTY_MAP) {
          e.preventDefault();
          if (down.has(e.code)) return;
          const midi = 60 + octave.current * 12 + QWERTY_MAP[e.code];
          down.set(e.code, midi);
          midiInput.emit({ type: 'noteon', midi, velocity: 0.7, device: 'computer' });
          return;
        }
        if (e.code === 'KeyZ') return void (octave.current = Math.max(-3, octave.current - 1));
        if (e.code === 'KeyX') return void (octave.current = Math.min(3, octave.current + 1));
      }
      // the Guitar view: undo / redo of note fixes, Esc closes the fix card (no piano edit keys)
      if (guitarShown(st.song, useGuitarUi.getState().view)) {
        if (mod && (e.code === 'KeyZ' || e.code === 'KeyY')) {
          e.preventDefault();
          if (e.code === 'KeyY' || e.shiftKey) st.redo();
          else st.undo();
          return;
        }
        if (e.code === 'Escape') return void useGuitarUi.getState().select(null);
        if (e.code === 'KeyE') return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        player.toggle();
      } else if (e.code === 'Home') {
        player.seek(0);
      } else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !st.editMode) {
        const delta = arrowSeekDelta({ key: e.code, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey });
        if (delta !== null) player.seek(player.getTime() + delta);
      } else if (isFullscreenKey(e)) {
        toggleStageFullscreen();
      } else if (e.code === 'KeyE' && !mod && (!isStageFullscreen() || useSettings.getState().sheet.view === 'sheet')) {
        st.setEditMode(!st.editMode);
      } else if (st.editMode) {
        if (mod && e.code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) st.redo();
          else st.undo();
        } else if (mod && e.code === 'KeyY') {
          e.preventDefault();
          st.redo();
        } else if (mod && e.code === 'KeyA') {
          e.preventDefault();
          const arr = currentArrangement(st);
          if (arr) st.select(arr.notes.map((n) => n.id));
        } else if (e.code === 'KeyA' && e.shiftKey && !e.altKey) {
          e.preventDefault();
          st.select(notesFrom());
        } else if (e.code === 'Delete' || e.code === 'Backspace') {
          e.preventDefault();
          st.deleteSelected();
        } else if (e.code === 'Escape') st.clearSelection();
        else if (e.code === 'KeyH' && !mod && !e.altKey) st.setHandSelected('toggle');
        else if (e.code === 'KeyL' && !mod && !e.altKey) st.setHandSelected('L');
        else if (e.code === 'KeyR' && !mod && !e.altKey) st.setHandSelected('R');
        else if (e.code === 'KeyQ' && !mod && !e.altKey) st.quantizeSelected(useTransport.getState().gridDivision);
        else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          e.preventDefault();
          st.transposeSelected((e.code === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1));
        } else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && st.selection.size && st.song) {
          e.preventDefault();
          const step = (60 / st.song.tempo.bpm / useTransport.getState().gridDivision) * (e.code === 'ArrowLeft' ? -1 : 1);
          const sel = st.selection;
          st.edit((notes) => notes.map((n) => (sel.has(n.id) ? { ...n, start: Math.max(0, n.start + step) } : n)), { coalesceKey: 'nudge' });
        }
      }
    };
    const onUp = (e: KeyboardEvent) => {
      const midi = down.get(e.code);
      if (midi === undefined) return;
      down.delete(e.code);
      midiInput.emit({ type: 'noteoff', midi, device: 'computer' });
    };
    // keys held when the window loses focus (or the switch goes off) never get their key-up here
    const releaseAll = () => {
      for (const midi of down.values()) midiInput.emit({ type: 'noteoff', midi, device: 'computer' });
      down.clear();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', releaseAll);
      releaseAll();
    };
  }, [computerKeys]);
}

/** Keeps the playback controller in sync with the open song, arrangement and transport options. */
function usePlayerSync() {
  const song = useStudio((s) => s.song);
  const arr = useStudio(currentArrangement);
  const transport = useTransport();
  // the Guitar view plays the guitar part with its own voice, in the part's sound (loaded with the Guitar code)
  const guitarView = useGuitarUi((s) => s.view);
  const guitarVolume = useGuitarUi((s) => s.volume);
  const guitarSource = useGuitarUi((s) => s.source);
  // the song's recording is attached to the player (it takes a moment to read)
  const [recording, setRecording] = useState<string | null>(null);
  // and its guitar on its own, when the import kept it (a full song)
  const [tracks, setTracks] = useState<{ song: string; original: Blob; guitar?: Blob } | null>(null);
  const guitar = guitarShown(song, guitarView) ? song!.guitar : undefined;
  const [voice, setVoice] = useState<GuitarStudioVoice | null>(null);
  const wantVoice = !!guitar;
  // the player made a new audio context (the phone's sound was stuck): the guitar voice is made again on it
  const [audioBuild, setAudioBuild] = useState(0);
  useEffect(() => getPlayer().onAudioRebuilt(() => setAudioBuild((n) => n + 1)), []);
  useEffect(() => {
    if (!wantVoice) return;
    let alive = true;
    let made: GuitarStudioVoice | null = null;
    void loadGuitar().then((m) => {
      if (!alive) return;
      made = m.createGuitarVoice(getPlayer());
      setVoice(made);
    });
    return () => {
      alive = false;
      // the piano notes first, then the piano voice: nothing of one is ever played by the other
      const a = currentArrangement(useStudio.getState());
      if (a) getPlayer().updateNotes(a.notes, a.pedal);
      getPlayer().setVoice(null);
      made?.dispose();
      setVoice(null);
    };
  }, [wantVoice, audioBuild]);
  const practice = useSettings((s) => s.practice);
  const songId = song?.id;
  const hasAudio = song?.hasAudio;

  useEffect(() => {
    const player = getPlayer();
    ensurePianoSamples();
    const unsub = player.subscribe(() => useTransport.setState({ playing: player.isPlaying }));
    const detach = attachInput();
    return () => {
      unsub();
      detach();
      player.pause();
      // phones: don't keep the decoded piano in memory under the next import
      releasePianoSamplesIfLight();
    };
  }, []);

  useEffect(() => {
    const player = getPlayer();
    const s = useStudio.getState().song;
    if (!s) return;
    const a = currentArrangement(useStudio.getState())!;
    player.pause();
    player.setSong(a.notes, a.pedal, s.tempo, s.duration);
    player.setNowPlaying(s.title);
    player.seek(0);
    player.setOriginalAudio(null);
    setRecording(null);
    setTracks(null);
    useGuitarUi.getState().setTrackOf(null);
    if (hasAudio)
      void Promise.all([getAudio(s.id), s.guitar ? getGuitarTrack(s.id).catch(() => undefined) : undefined]).then(([original, guitar]) => {
        if (!original || useStudio.getState().song?.id !== s.id) return;
        setTracks({ song: s.id, original, ...(guitar ? { guitar } : {}) });
        useGuitarUi.getState().setTrackOf(guitar ? s.id : null);
        setRecording(s.id);
      });
    useTransport.setState({ loop: null, loopEnabled: false });
  }, [songId, hasAudio]);

  useEffect(() => {
    const player = getPlayer();
    if (guitar && voice) {
      // the notes before the voice (also while playing): the piano's notes never reach the guitar voice
      const notes: Note[] = voice.playNotes(guitar);
      player.updateNotes(notes, []);
      player.setVoice(voice);
    } else if (arr) {
      player.updateNotes(arr.notes, arr.pedal);
      player.setVoice(null);
    }
  }, [arr, guitar, voice]);
  // which of them the player has: the guitar on its own only while the Guitar view plays it
  const attached = !tracks || tracks.song !== songId ? null : guitar && guitarSource === 'track' && tracks.guitar ? tracks.guitar : tracks.original;
  useEffect(() => {
    if (attached) getPlayer().setOriginalAudio(attached);
  }, [attached]);
  // the Guitar view plays the recording, the guitar sound or both; without a recording always the guitar sound
  const hasRecording = !!songId && recording === songId;
  useEffect(() => {
    const plays = guitar && hasRecording ? guitarSource : 'guitar';
    voice?.setVolume(plays === 'original' || plays === 'track' ? 0 : guitarVolume);
    getPlayer().setOriginalMix(guitar ? (plays === 'guitar' ? 0 : guitarVolume) : null);
  }, [voice, guitarVolume, guitarSource, hasRecording, guitar, audioBuild]);
  // a tab made before the guitar sound followed the recording: listened to once, when that sound is first wanted
  const wantsHow = !!guitar && hasRecording && guitarSource !== 'original' && guitarSource !== 'track';
  useEffect(() => {
    if (!wantsHow || !songId) return;
    const stop = new AbortController();
    void loadGuitar().then(async (m) => {
      const part = m.needsHearing(useStudio.getState().song?.guitar);
      const blob = part && (await getAudio(songId));
      if (!part || !blob || stop.signal.aborted) return;
      const patch = await m.hearHow(blob, part, stop.signal);
      const now = useStudio.getState().song;
      if (!patch || stop.signal.aborted || now?.id !== songId || !now.guitar) return;
      useStudio.getState().updateSong({ guitar: patch(now.guitar) });
    });
    return () => stop.abort();
  }, [wantsHow, songId]);
  // the guitar sound takes on the tone of the guitar in the recording (its guitar on its own, or a recording of only a
  // guitar): measured once for each sound, when it is first heard
  const matchTone = useGuitarUi((s) => s.matchTone);
  const part = guitar?.parts.find((p) => p.id === guitar.active) ?? guitar?.parts[0];
  const partId = part?.id;
  const sound = part?.sound ?? 'clean';
  const tones = song?.guitarTone;
  const measured = !!(partId && tones?.[partId]?.[sound]);
  const alone = tracks?.song !== songId ? undefined : (tracks?.guitar ?? (part?.source.kind === 'transcribed' && part.source.input === 'guitar' ? tracks?.original : undefined));
  useEffect(() => {
    if (!voice) return;
    let gone = false;
    void loadGuitar().then((m) => !gone && voice.setTone(matchTone && partId ? m.toneOf(tones, partId, sound) : null));
    return () => {
      gone = true;
    };
  }, [voice, matchTone, tones, partId, sound]);
  const wantsTone = !!voice && wantsHow && matchTone && !measured && !!alone;
  useEffect(() => {
    if (!wantsTone || !alone || !songId || !partId) return;
    const stop = new AbortController();
    void loadGuitar().then(async (m) => {
      const p = useStudio.getState().song?.guitar?.parts.find((x) => x.id === partId);
      const tone = p && !stop.signal.aborted && (await m.matchTone(alone, p, sound, stop.signal));
      const now = useStudio.getState().song;
      if (!tone || stop.signal.aborted || now?.id !== songId) return;
      // (not part of what undo restores, so the undo history stays)
      useStudio.getState().updateSong({ guitarTone: { ...now.guitarTone, [partId]: { ...now.guitarTone?.[partId], [sound]: tone } } });
    });
    return () => stop.abort();
  }, [wantsTone, alone, songId, partId, sound]);
  useEffect(() => () => getPlayer().setOriginalMix(null), []);

  // time-signature changes on the sheet: the metronome accents the sheet's bar lines
  const sheetMeters = song?.sheet?.meters;
  useEffect(() => {
    const s = useStudio.getState().song;
    if (!s?.sheet?.meters?.length) {
      getPlayer().setBarAccent(null);
      return;
    }
    const time = buildSheet(s, useStudio.getState().difficulty).time;
    getPlayer().setBarAccent((b) => {
      const pos = time.toPos(b);
      const m = time.measureOf(Math.round(pos));
      return Math.abs(pos - time.measureStart(m)) < 0.5;
    });
  }, [sheetMeters, song?.sheet?.grid]);

  // an edit that changed the tempo or the length (a sheet edit past the end, undo of one): the
  // player takes the new values without losing its place. A tempo set for the song (every time
  // scaled by one factor, up to a tempo set later on the sheet; or the undo of that) keeps the
  // place in the music: the playback position and the loop move with it.
  const tempo = song?.tempo;
  const duration = song?.duration;
  const synced = useRef<{ id?: string; tempo?: TempoInfo; duration?: number }>({});
  useEffect(() => {
    const prev = synced.current;
    synced.current = { id: songId, tempo, duration };
    if (!songId || prev.id !== songId || (prev.tempo === tempo && prev.duration === duration)) return;
    const s = useStudio.getState().song;
    const a = s && currentArrangement(useStudio.getState());
    if (!s || !a) return;
    const map = prev.tempo && prev.duration ? tempoScaleMap(prev.tempo, prev.duration, s.tempo, s.duration) : null;
    const player = getPlayer();
    const t = map ? map(player.getTime()) : player.getTime();
    const playing = player.isPlaying;
    if (playing) player.pause();
    player.setSong(a.notes, a.pedal, s.tempo, s.duration);
    player.seek(Math.min(t, s.duration));
    if (map) {
      const loop = useTransport.getState().loop;
      if (loop) useTransport.setState({ loop: { start: map(loop.start), end: Math.min(s.duration, map(loop.end)) } });
    }
    if (playing) void player.play();
  }, [songId, tempo, duration]);

  useEffect(() => {
    getPlayer().setOptions({
      rate: transport.rate,
      hands: transport.hands,
      loop: transport.loopEnabled ? transport.loop : null,
      metronome: practice.metronome,
      metronomeVolume: practice.metronomeVolume,
      countIn: practice.countIn,
    });
  }, [transport.rate, transport.hands, transport.loop, transport.loopEnabled, practice]);
}

export default function StudioPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { song, loading, error, open, difficulty, setDifficulty, editMode, setEditMode, saving } = useStudio();
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 1100);
  const [tab, setTab] = useState<PanelTab>('look');
  const [exportOpen, setExportOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [thumbOpen, setThumbOpen] = useState(false);
  const view = useSettings((s) => s.sheet.view);
  // the sheet's edit tools: a row under the header, a dock above the transport, or (a phone held
  // sideways) a column beside the music that the sheet view draws itself
  const sheetTools = useSheetDockLayout();
  const writing = useSheetUi((s) => s.addMode);
  const writePiano = useSettings((s) => s.sheet.writePiano);
  const [computerKeys, setComputerKeys] = useState(false);
  const importDemo = useImport((s) => s.importDemo);
  const guitarView = useGuitarUi((s) => s.view);
  const guitarOn = guitarShown(song, guitarView);
  const hasGuitarPart = songHasGuitarPart(song);
  // the first time a song just imported as guitar opens, it opens in the Guitar view (after that, the
  // view stays whatever was picked last)
  const openedId = song?.id;
  useEffect(() => {
    const ui = useGuitarUi.getState();
    if (openedId && ui.openOnce === openedId) {
      ui.set({ view: true });
      ui.consumeOpenOnce();
    }
  }, [openedId]);
  // the panel's Guitar tab only exists for songs with a guitar part; the Guitar view shows only the
  // Guitar, Sound and Song tabs (the piano roll's Look, Labels and Practice are about the piano)
  useEffect(() => {
    if (tab === 'guitar' && !hasGuitarPart) setTab('look');
    else if ((tab === 'practice' || tab === 'look' || tab === 'labels') && guitarOn) setTab('guitar');
  }, [tab, hasGuitarPart, guitarOn]);

  useEffect(() => {
    if (id) void open(id);
    else if (song) navigate(`/studio/${song.id}`, { replace: true });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // /studio/:id?analyze=1 (the toast after a crash during "Analyze again"): the Notes tab with the
  // dialog open, once the song is loaded; the parameter goes (a reload doesn't open it again)
  const [search] = useSearchParams();
  const wantsAnalyze = search.get('analyze') === '1';
  const loadedId = !loading && song?.id === id ? id : undefined;
  useEffect(() => {
    if (!wantsAnalyze || !loadedId) return;
    setTab('arrangement');
    setPanelOpen(true);
    useStudio.getState().setAnalyzeOpen(true);
    navigate(`/studio/${encodeURIComponent(loadedId)}`, { replace: true });
  }, [wantsAnalyze, loadedId]); // eslint-disable-line react-hooks/exhaustive-deps
  // /studio/:id?level=medium (a share page's "Open in Studio", src/pages/Share.tsx): that level, on the sheet
  // music; the parameter goes once applied
  const wantsLevel = search.get('level');
  useEffect(() => {
    if (!wantsLevel || !loadedId) return;
    if ((['easy', 'medium', 'hard'] as string[]).includes(wantsLevel)) {
      useStudio.getState().setDifficulty(wantsLevel as Difficulty);
      useSettings.getState().setSheet({ view: 'sheet' });
    }
    navigate(`/studio/${encodeURIComponent(loadedId)}`, { replace: true });
  }, [wantsLevel, loadedId]); // eslint-disable-line react-hooks/exhaustive-deps
  // a song just made with "Write music" (Import): Hard, on the sheet, in Edit mode with Write mode on
  // and the cursor at the start in the right hand (once)
  useEffect(() => {
    const ui = useSheetUi.getState();
    if (!loadedId || ui.openWrite !== loadedId) return;
    ui.set({ openWrite: null });
    const st = useStudio.getState();
    st.setDifficulty('hard');
    useSettings.getState().setSheet({ view: 'sheet' });
    useGuitarUi.getState().set({ view: false });
    st.setEditMode(true);
    ui.set({ addMode: true, addLen: 12, triplet: false, writeHand: 'R', write: { key: `${loadedId}:hard`, R: 0, L: 0, last: { R: null, L: null } }, help: false, menu: null });
  }, [loadedId]);
  // "Analyze again" opened from elsewhere (the Reset toast): show the Notes tab under it
  const analyzeOpen = useStudio((s) => s.analyzeOpen);
  useEffect(() => {
    if (analyzeOpen) setTab('arrangement');
  }, [analyzeOpen]);

  usePlayerSync();
  useStudioKeyboard(computerKeys);

  // "Set the tempo" (the sheet-music notice, the sheet's tempo mark, the speed menu): the Notes tab
  useEffect(() => {
    const open = () => {
      setPanelOpen(true);
      setTab('arrangement');
    };
    window.addEventListener(OPEN_TEMPO_EVENT, open);
    return () => window.removeEventListener(OPEN_TEMPO_EVENT, open);
  }, []);

  if (!id && !song) {
    return (
      <EmptyState
        icon={<Music2 size={22} />}
        title="No song open"
        action={
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => navigate('/import')}>
              Import music
            </Button>
            <Button icon={<Library size={15} />} onClick={() => navigate('/library')}>
              Library
            </Button>
            <Button variant="ghost" icon={<Sparkles size={15} />} onClick={async () => navigate(`/studio/${await importDemo()}`)}>
              Demo
            </Button>
          </div>
        }
      >
        Import a song or open one from your library to start playing.
      </EmptyState>
    );
  }
  // a song that failed to open while another is still loaded (Back to a deleted song) shows this too
  if (error && !loading && (!song || (id && song.id !== id))) {
    return (
      <EmptyState icon={<AlertTriangle size={22} />} title="Couldn’t open this song" action={<Button onClick={() => navigate('/library')}>Go to library</Button>}>
        {error}
      </EmptyState>
    );
  }
  if (loading || !song || (id && song.id !== id)) {
    return (
      <div className="flex h-full items-center justify-center text-ink-300">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  const counts = (d: Difficulty) => song.arrangements[d].notes.length;
  const tabs: { id: PanelTab; label: string; icon: typeof Palette }[] = guitarOn
    ? [
        { id: 'guitar', label: 'Guitar', icon: Guitar },
        { id: 'sound', label: 'Sound', icon: SlidersHorizontal },
        { id: 'arrangement', label: 'Song', icon: ListMusic },
      ]
    : [
    { id: 'look', label: 'Look', icon: Palette },
    { id: 'labels', label: 'Labels', icon: Type },
    { id: 'sound', label: 'Sound', icon: SlidersHorizontal },
    // practice mode follows the piano notes: not offered in the Guitar view
    ...(guitarOn ? [] : [{ id: 'practice' as const, label: 'Practice', icon: Target }]),
    { id: 'arrangement', label: 'Notes', icon: ListMusic },
    ...(hasGuitarPart ? [{ id: 'guitar' as const, label: 'Guitar', icon: Guitar }] : []),
      ];

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b border-ink-800 bg-ink-900/95 px-3 py-2 md:flex-nowrap md:px-4">
          <div className="mr-auto flex w-full min-w-0 items-center gap-2 md:w-auto md:flex-1">
            <input
              value={song.title}
              onChange={(e) => useStudio.getState().updateSong({ title: e.target.value })}
              aria-label="Song title"
              className="focus-ring min-w-0 truncate rounded-md bg-transparent px-1 text-[15px] md:min-w-12 font-semibold text-ink-50 hover:bg-ink-800"
              style={{ width: `${Math.min(36, Math.max(8, song.title.length + 1))}ch` }}
            />
            {song.transcription.estimated ? (
              <Link to="/accuracy" title="Notes were estimated from audio by AI and may contain mistakes — see how accurate it is" className="focus-ring rounded-md">
                <Badge tone="warn">AI transcription</Badge>
              </Link>
            ) : readFromSheet(song) ? (
              <SheetReaderBadge song={song} />
            ) : (
              <Badge tone="ok" title={song.source.written ? 'Notes you wrote on the sheet' : undefined}>
                {song.source.written ? 'Written' : song.source.kind === 'midi' ? 'MIDI' : song.source.kind === 'score' ? 'Sheet music' : 'Exact'}
              </Badge>
            )}
            <span className="hidden text-[11.5px] text-ink-400 2xl:inline">{saving ? 'Saving…' : 'Saved'}</span>
            {/* phones: the switch shares the title row; with a third view (Guitar) it moves to the row below */}
            {!hasGuitarPart && <ViewSwitch className="ml-auto md:hidden" />}
            <IconButton className={cn('md:hidden', hasGuitarPart && 'ml-auto')} label={panelOpen ? 'Hide panel' : 'Show panel'} onClick={() => setPanelOpen((o) => !o)}>
              {panelOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
            </IconButton>
          </div>
          {!guitarOn && (
          <Segmented<Difficulty>
            ariaLabel="Difficulty"
            value={difficulty}
            onChange={setDifficulty}
            options={(['easy', 'medium', 'hard'] as Difficulty[]).map((d) => ({
              value: d,
              label: (
                <span className="flex items-center gap-1.5 capitalize">
                  {say(d)}
                  <span className="ui-count hidden font-mono text-[10.5px] text-ink-400 sm:inline">{counts(d)}</span>
                </span>
              ),
              title: `${counts(d)} notes`,
            }))}
          />
          )}
          <ViewSwitch className={hasGuitarPart ? 'inline-flex' : 'hidden md:inline-flex'} />
          {/* on: an outlined look of its own (Export Video next to it is solid blue); 44 px on phones */}
          {!guitarOn && (
          <Button
            size="sm"
            variant="subtle"
            icon={<PencilRuler size={15} />}
            onClick={() => setEditMode(!editMode)}
            title={editMode ? 'Stop editing (E)' : 'Edit notes (E)'}
            aria-pressed={editMode}
            className={cn('max-sm:h-11 max-sm:min-w-11', editMode && 'bg-accent-500/15 text-accent-200 ring-2 ring-accent-400 hover:bg-accent-500/25')}
            aria-label={editMode ? 'Editing' : 'Edit'}
            data-testid="studio-edit"
          >
            {/* the word from 420 px (a phone's header has no room for it): the outline marks it on */}
            <span className="hidden min-[420px]:inline">{editMode ? 'Editing' : 'Edit'}</span>
          </Button>
          )}
          {/* the Guitar view: no video button (videos show the piano), and its Full screen button here, where it covers no notes */}
          {guitarOn ? (
            <IconButton label="Full screen (F)" onClick={() => toggleStageFullscreen()} data-fs-enter data-testid="guitar-fullscreen">
              <Maximize size={17} />
            </IconButton>
          ) : (
          <Button size="sm" variant="primary" icon={<Film size={15} />} onClick={() => setExportOpen(true)}>
            <span className="hidden lg:inline">Export Video</span>
          </Button>
          )}
          <ExportMenu onVideo={() => setExportOpen(true)} onThumbnail={() => setThumbOpen(true)} onSheetPdf={() => setPdfOpen(true)} onShare={() => setShareOpen(true)} tabNote={guitarOn ? (activePart(song.guitar)?.source.kind === 'from-piano' ? 'from-piano' : 'heard') : false} />
          <IconButton className="max-md:hidden" label={panelOpen ? 'Hide panel' : 'Show panel'} onClick={() => setPanelOpen((o) => !o)}>
            {panelOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
          </IconButton>
        </header>
        <SheetReaderNotice key={song.id} song={song} />
        {editMode && !guitarOn &&
          (view === 'sheet' ? (
            sheetTools === 'row' && (
              <Suspense fallback={<div className="h-[45px] border-b border-ink-800 bg-ink-900/95" />}>
                <SheetEditBar layout="row" />
              </Suspense>
            )
          ) : (
            <EditToolbar />
          ))}
        {/* full screen covers the app and the controls around the view (edit mode is for the normal layout) */}
        {/* the sheet music has its own toolbar in the stage's corner: its Full screen button lives there */}
        {/* the sheet keeps Edit mode in full screen (its edit tools dock inside the stage) */}
        <FullscreenStage onEnter={() => useSettings.getState().sheet.view !== 'sheet' && setEditMode(false)} enterButton={!guitarOn && view !== 'sheet'} overNotes={guitarOn || view !== 'sheet'} controlsAtBottom={guitarOn}>
          {guitarOn ? (
            <Suspense
              fallback={
                <div className="absolute inset-0 flex items-center justify-center bg-ink-950 text-ink-400">
                  <Loader2 className="animate-spin" size={22} />
                </div>
              }
            >
              <GuitarView />
            </Suspense>
          ) : view === 'sheet' ? (
            <Suspense
              fallback={
                <div className="absolute inset-0 flex items-center justify-center bg-ink-950 text-ink-400">
                  <Loader2 className="animate-spin" size={22} />
                </div>
              }
            >
              <SheetMusicView />
            </Suspense>
          ) : (
            <PianoRollView />
          )}
        </FullscreenStage>
        {/* Write mode on a computer: a piano under the music (a key writes that note at the cursor) */}
        {editMode && !guitarOn && view === 'sheet' && sheetTools === 'row' && writing && writePiano && (
          <Suspense fallback={<div className="h-[121px] border-t border-ink-800 bg-ink-900" />}>
            <SheetPianoStrip />
          </Suspense>
        )}
        {/* phones and tablets: the sheet's edit tools as a dock above the transport */}
        {editMode && !guitarOn && view === 'sheet' && sheetTools === 'dock' && (
          <Suspense fallback={null}>
            <SheetEditBar layout="dock" />
          </Suspense>
        )}
        <Transport compact={editMode && !guitarOn && view === 'sheet' && sheetTools !== 'row'} guitar={guitarOn} />
      </div>

      {panelOpen && (
        <aside className="absolute inset-y-0 right-0 z-30 flex w-[min(340px,92vw)] flex-col border-l border-ink-800 bg-ink-900 shadow-2xl xl:static xl:z-auto xl:shadow-none">
          <div role="tablist" className="flex shrink-0 items-stretch border-b border-ink-800 px-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                title={t.label}
                className={cn(
                  'focus-ring flex flex-1 flex-col items-center gap-0.5 border-b-2 py-2 text-[10.5px] font-medium transition-colors',
                  tab === t.id ? 'border-accent-500 text-ink-50' : 'border-transparent text-ink-400 hover:text-ink-100',
                )}
              >
                <t.icon size={16} />
                {t.label}
              </button>
            ))}
            {/* below xl the panel covers the header's Hide panel button, so it has its own */}
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label="Close panel"
              title="Close panel"
              className="focus-ring flex w-11 shrink-0 items-center justify-center text-ink-400 hover:text-ink-100 xl:hidden"
            >
              <X size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === 'look' && <LookPanel />}
            {tab === 'labels' && <LabelsPanel />}
            {tab === 'sound' && !guitarOn && <SoundPanel />}
            {tab === 'sound' && guitarOn && (
              <Suspense fallback={null}>
                <GuitarSoundPanel />
              </Suspense>
            )}
            {tab === 'practice' && <PracticePanel computerKeys={computerKeys} setComputerKeys={setComputerKeys} />}
            {tab === 'arrangement' && !guitarOn && <ArrangementPanel />}
            {tab === 'arrangement' && guitarOn && (
              <Suspense fallback={null}>
                <GuitarSongPanel />
              </Suspense>
            )}
            {tab === 'guitar' && hasGuitarPart && (
              <Suspense fallback={null}>
                <GuitarPanel />
              </Suspense>
            )}
          </div>
          <div className="border-t border-ink-800 px-4 py-2 text-[11px] text-ink-400">
            <Link to="/settings" className="hover:text-ink-200">
              Keyboard shortcuts & defaults →
            </Link>
          </div>
        </aside>
      )}
      <ExportVideoDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      <ThumbnailDialog open={thumbOpen} onClose={() => setThumbOpen(false)} />
      <AnalyzeAgainDialog />
      <SheetPdfDialog open={pdfOpen} onClose={() => setPdfOpen(false)} />
      <ShareDialog open={shareOpen} onClose={() => setShareOpen(false)} />
    </div>
  );
}

/**
 * How the times of a song moved between two of its tempos when its tempo was set (lib/sheet/retime.ts
 * scaleSongTempo, or the undo of that): every time scaled by one factor k, or scaled up to a time T1
 * and moved by T1·(k − 1) after it. null: any other change (the music did not move like that).
 */
function tempoScaleMap(t0: TempoInfo, d0: number, t1: TempoInfo, d1: number): ((t: number) => number) | null {
  const a = t0.beats;
  const b = t1.beats;
  if (a.length !== b.length || a.length < 2 || !(d0 > 0) || Math.abs(d1 - d0) < 1e-9) return null;
  const near = (x: number, y: number) => Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y));
  const fits = (f: (t: number) => number) => near(f(d0), d1) && a.every((x, i) => near(f(x), b[i]));
  const r = d1 / d0;
  const uniform = (t: number) => t * r;
  if (fits(uniform)) return uniform;
  const i0 = a.findIndex((x) => x > 1e-3);
  if (i0 < 0) return null;
  const k = b[i0] / a[i0];
  const shift = b[b.length - 1] - a[a.length - 1];
  if (!(k > 0) || Math.abs(k - 1) < 1e-9) return null;
  const T1 = shift / (k - 1);
  const piecewise = (t: number) => (t <= T1 ? t * k : t + shift);
  return T1 > 0 && fits(piecewise) ? piecewise : null;
}
