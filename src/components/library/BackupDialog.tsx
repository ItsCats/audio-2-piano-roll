/** My Library → Back up: every song in one file, and the songs of such a file back (lib/storage/backup.ts). */
import { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen } from 'lucide-react';
import { backupFileName, makeBackup, restoreBackup, type RestoreResult } from '../../lib/storage/backup';
import { say } from '../../i18n';
import { recordingBytes } from '../../lib/storage/db';
import { ZIP_MAX_BYTES } from '../../lib/storage/zipStore';
import { saveBlobAs } from '../../lib/saveBlob';
import { useLibrary } from '../../state/libraryStore';
import { Button, Modal, ProgressBar } from '../ui';

const size = (bytes: number): string => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);

type State = { step: 'idle' } | { step: 'saving' | 'adding'; fraction: number } | { step: 'saved'; songs: number } | { step: 'added'; result: RestoreResult } | { step: 'failed'; message: string };

export function BackupDialog({ onClose }: { onClose: () => void }) {
  const songs = useLibrary((s) => s.songs.length);
  const refresh = useLibrary((s) => s.refresh);
  const [recordings, setRecordings] = useState<number | null>(null);
  const [withRecordings, setWithRecordings] = useState(true);
  const [state, setState] = useState<State>({ step: 'idle' });
  const picker = useRef<HTMLInputElement>(null);
  const run = useRef<AbortController | null>(null);
  useEffect(() => {
    void recordingBytes().then(setRecordings, () => setRecordings(0));
    return () => run.current?.abort();
  }, []);
  // (songs add little: the largest are a few MB)
  const tooBig = (recordings ?? 0) > ZIP_MAX_BYTES * 0.95;
  const busy = state.step === 'saving' || state.step === 'adding';

  const go = async (step: 'saving' | 'adding', work: (opts: { signal: AbortSignal; onProgress: (p: { fraction: number }) => void }) => Promise<State>) => {
    const ac = new AbortController();
    run.current = ac;
    setState({ step, fraction: 0 });
    let shown = 0;
    try {
      const next = await work({
        signal: ac.signal,
        onProgress: ({ fraction }) => {
          if (fraction - shown < 0.01 && fraction < 1) return;
          shown = fraction;
          setState({ step, fraction });
        },
      });
      setState(next);
    } catch (e) {
      if (!ac.signal.aborted) setState({ step: 'failed', message: e instanceof Error ? e.message : String(e) });
      else setState({ step: 'idle' });
    }
    if (step === 'adding') void refresh();
  };
  const save = () =>
    go('saving', async (opts) => {
      const b = await makeBackup({ ...opts, recordings: withRecordings && !tooBig });
      saveBlobAs(b.file, backupFileName());
      return { step: 'saved', songs: b.songs };
    });
  const restore = (file: File) => go('adding', async (opts) => ({ step: 'added', result: await restoreBackup(file, opts) }));

  return (
    <Modal open onClose={onClose} title="Back up my library" closable={!busy}>
      <div className="flex flex-col gap-5 p-5 text-[14px] leading-relaxed text-ink-200">
        {busy ? (
          <div className="flex flex-col gap-3" role="status">
            <p className="text-ink-50">{state.step === 'saving' ? 'Making your backup…' : 'Adding your songs…'}</p>
            <ProgressBar value={state.fraction} />
            <Button className="self-end" variant="ghost" onClick={() => run.current?.abort()}>
              Cancel
            </Button>
          </div>
        ) : (
          <>
            {state.step === 'saved' && (
              <p role="status" className="text-ok">
                {state.songs === 1 ? 'Your backup with 1 song is ready.' : `Your backup with ${state.songs} songs is ready.`} Keep it somewhere safe, like a cloud drive.
              </p>
            )}
            {state.step === 'added' && (
              <div role="status" className="flex flex-col gap-1">
                <p className="text-ok">{state.result.added === 1 ? 'Added 1 song.' : `Added ${state.result.added} songs.`}</p>
                {state.result.here > 0 && <p>{state.result.here === 1 ? '1 song was already here and stayed as it is.' : `${state.result.here} songs were already here and stayed as they are.`}</p>}
                {state.result.failed > 0 && <p className="text-bad">{state.result.failed === 1 ? '1 song is damaged in the backup and was left out.' : `${state.result.failed} songs are damaged in the backup and were left out.`}</p>}
                {state.result.full && <p className="text-bad">This browser’s storage is full, so the rest was not added. Free up some space, then choose the same file again.</p>}
              </div>
            )}
            {state.step === 'failed' && (
              <p role="alert" className="text-bad">
                {say(state.message)}
              </p>
            )}
            <section className="flex flex-col gap-3" aria-label="Save a backup">
              <p>Your songs are saved only in this browser. If its data is cleared, they are gone. A backup puts them all in one file.</p>
              {!!recordings && (
                <label className="flex min-h-11 cursor-pointer items-start gap-3">
                  <input type="checkbox" checked={withRecordings && !tooBig} disabled={tooBig} onChange={(e) => setWithRecordings(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent-500)]" />
                  <span>
                    <span className="text-ink-50">Include the original recordings ({size(recordings)})</span>
                    <span className="block text-[12.5px] text-ink-300">{tooBig ? 'They are too large for one file, so this backup has your songs without them.' : 'Needed to hear the original audio or to analyze a song again.'}</span>
                  </span>
                </label>
              )}
              <Button variant="primary" className="h-11 self-start px-5" icon={<Download size={16} />} disabled={!songs || recordings === null} onClick={() => void save()}>
                Save backup
              </Button>
            </section>
            <section className="flex flex-col gap-3 border-t border-ink-700 pt-5" aria-label="Bring songs back">
              <p>Have a backup? Its songs are added to this library. Songs that are already here stay as they are.</p>
              <Button className="h-11 self-start px-5" icon={<FolderOpen size={16} />} onClick={() => picker.current?.click()}>
                Choose a backup
              </Button>
              {/* (no accept: iPhones gray out files with an ending they don't know) */}
              <input
                ref={picker}
                type="file"
                hidden
                data-testid="backup-file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void restore(f);
                }}
              />
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
