import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { crashChecksDone, importBusy, resumeBlend, resumePianoModel, resumeTranscriber, useImport, type PendingWithTranscriber } from '../../state/importStore';
import { discardInterrupted, findInterruptedImport, interruptedNotice, stillInterrupted } from '../../state/interruptedImport';
import { toast, useToasts, type ToastAction } from '../../state/toastStore';
import { countFail } from '../../lib/countUse';
import { saveBlobAs } from '../../lib/saveBlob';
import { watchDatabaseBlocked } from '../../lib/storage/db';
import { setAppNavigate } from '../../lib/appNavigate';

const CLOSED = 'piano2vision-closed-import';
/** The page closed or crashed in the middle of this import: counted once, not on every visit until it is answered. */
function countClosed(rec: { id: string; kind: PendingWithTranscriber['kind'] }): void {
  try {
    if (localStorage.getItem(CLOSED) === rec.id) return;
    localStorage.setItem(CLOSED, rec.id);
  } catch {
    return; // storage blocked: it could be counted again and again
  }
  countFail('closed', { kind: rec.kind });
}

/**
 * Once per page load: if the previous page died mid-import (see state/interruptedImport.ts), say so
 * and offer Try again / Discard (and Save recording for recordings). Renders nothing itself; the
 * notice is a toast that stays until it is answered.
 */
export function InterruptedImportNotice() {
  const navigate = useNavigate();
  // toast buttons shown by the stores navigate in the app (lib/appNavigate.ts)
  useEffect(() => {
    setAppNavigate((to) => navigate(to));
    return () => setAppNavigate(null);
  }, [navigate]);
  // after an update, a tab still running the previous version keeps the library closed to this one
  useEffect(() => {
    let shown: number | null = null;
    const off = watchDatabaseBlocked((blocked) => {
      if (blocked && shown === null) {
        shown = useToasts
          .getState()
          .push(
            { kind: 'warn', title: 'Piano2Vision is open in another tab', body: 'Close or reload the other tab to open your library here (the app was updated).' },
            0,
          );
      } else if (!blocked && shown !== null) {
        useToasts.getState().dismiss(shown);
        shown = null;
      }
    });
    return () => {
      off();
      if (shown !== null) useToasts.getState().dismiss(shown);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    void Promise.all([findInterruptedImport(), crashChecksDone()]).then(([rec]) => {
      if (!alive || !rec) return;
      countClosed(rec);
      // (after the crash checks: a record whose High accuracy run took the tab down is resumed with the Normal piano model)
      const r = rec as PendingWithTranscriber;
      const n = interruptedNotice(rec, resumeTranscriber(r), undefined, resumeBlend(r), resumePianoModel(r));
      const actions: ToastAction[] = [];
      const resume: ToastAction['onClick'] = async () => {
          if (importBusy(useImport.getState().job)) {
            toast.info('Another import is running', 'Try again once it has finished.');
            return false;
          }
          if (!(await stillInterrupted(rec.id))) {
            toast.info('Already taken care of', 'This import was restarted or discarded in another tab.');
            return;
          }
          if (importBusy(useImport.getState().job)) return false;
          navigate(rec.kind === 'capture' ? '/import?tab=record' : rec.kind === 'score' ? '/import?tab=midi' : '/import');
          void useImport.getState().resumePending(rec);
        };
      if (n.canRetry) actions.push({ label: 'Try again', variant: 'primary', onClick: resume });
      if (n.canSave && rec.blob) {
        const blob = rec.blob;
        actions.push({ label: 'Save recording', onClick: () => (saveBlobAs(blob, rec.fileName), false) });
      }
      actions.push({ label: 'Discard', variant: 'ghost', onClick: () => void discardInterrupted(rec.id) });
      useToasts.getState().push({ kind: 'warn', title: n.title, body: n.body, actions }, 0);
    });
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
