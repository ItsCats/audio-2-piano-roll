/**
 * A small request to the user, like the one for an unfinished import: a toast that stays until it is answered. Asked
 * once per browser, at most one per visit, and never over someone's work (the Studio, shared music, a running import);
 * `inStudio`: also there, at a moment when it is in nobody's way (the song has been played for a while and is stopped,
 * nothing is being edited, no dialog or full screen is open).
 */
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useImport } from '../../state/importStore';
import { useToasts, type ToastAction } from '../../state/toastStore';
import { useStudio } from '../../state/studioStore';
import { useTransport } from '../../state/transportStore';
import { useStageFullscreen } from '../../state/fullscreenStore';

export interface Reminder {
  title: string;
  body: string;
  actions: ToastAction[];
}

let askedThisVisit = false;
/** seconds a song is played in the Studio before anything is asked there */
export const LISTENED_S = 20;

/** In the Studio: their own song has been played for a while, and now nothing is going on. */
function useQuietStudio(wanted: boolean): boolean {
  const playing = useTransport((s) => s.playing);
  const editing = useStudio((s) => s.editMode);
  const own = useStudio((s) => !!s.song && s.song.source.kind !== 'demo');
  const full = useStageFullscreen((s) => s.mode !== 'off');
  const [listened, setListened] = useState(false);
  useEffect(() => {
    if (!wanted || !playing || !own || listened) return;
    const timer = setTimeout(() => setListened(true), LISTENED_S * 1000);
    return () => clearTimeout(timer);
  }, [wanted, playing, own, listened]);
  return wanted && own && listened && !playing && !editing && !full;
}

const answered = (key: string): boolean => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return true; // storage blocked: the answer could not be remembered, so nothing is asked at all
  }
};

/** Asks `make()` once `ready`, `wait` ms after the page is quiet. `key`: where the answer is remembered. */
export function useReminder(key: string, ready: boolean, wait: number, make: () => Reminder, inStudio = false): void {
  const { pathname } = useLocation();
  const busy = useImport((s) => !!s.job && s.job.stage !== 'done' && s.job.stage !== 'error');
  const studio = /^\/studio\/./.test(pathname);
  const quiet = useQuietStudio(inStudio && studio && ready);
  const now = ready && !busy && (!/^\/(studio|s|admin)(\/|$)/.test(pathname) || quiet);
  useEffect(() => {
    if (!now || askedThisVisit || answered(key)) return;
    const timer = setTimeout(() => {
      const store = useToasts;
      // another question is open (an unfinished import): that one matters more; nor over a dialog
      if (askedThisVisit || answered(key) || store.getState().toasts.some((t) => t.actions?.length) || document.querySelector('[aria-modal="true"]')) return;
      askedThisVisit = true;
      const id = store.getState().push({ kind: 'info', ...make(), high: studio }, 0);
      const off = store.subscribe((s) => {
        if (s.toasts.some((t) => t.id === id)) return;
        off();
        try {
          localStorage.setItem(key, '1');
        } catch {
          /* storage blocked */
        }
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [now, key, wait]); // eslint-disable-line react-hooks/exhaustive-deps
}
