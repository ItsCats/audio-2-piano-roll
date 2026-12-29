/**
 * A small request to the user, like the one for an unfinished import: a toast that stays until it is answered. Asked
 * once per browser, at most one per visit, and never over someone's work (Studio, shared music, a running import).
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useImport } from '../../state/importStore';
import { useToasts, type ToastAction } from '../../state/toastStore';

export interface Reminder {
  title: string;
  body: string;
  actions: ToastAction[];
}

let askedThisVisit = false;

const answered = (key: string): boolean => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return true; // storage blocked: the answer could not be remembered, so nothing is asked at all
  }
};

/** Asks `make()` once `ready`, `wait` ms after the page is quiet. `key`: where the answer is remembered. */
export function useReminder(key: string, ready: boolean, wait: number, make: () => Reminder): void {
  const { pathname } = useLocation();
  const busy = useImport((s) => !!s.job && s.job.stage !== 'done' && s.job.stage !== 'error');
  const now = ready && !busy && !/^\/(studio|s|admin)(\/|$)/.test(pathname);
  useEffect(() => {
    if (!now || askedThisVisit || answered(key)) return;
    const timer = setTimeout(() => {
      const store = useToasts;
      // another question is open (an unfinished import): that one matters more
      if (askedThisVisit || answered(key) || store.getState().toasts.some((t) => t.actions?.length)) return;
      askedThisVisit = true;
      const id = store.getState().push({ kind: 'info', ...make() }, 0);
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

export const writeMail = (to: string, subject: string): void => window.location.assign(`mailto:${to}?subject=${encodeURIComponent(subject)}`);
