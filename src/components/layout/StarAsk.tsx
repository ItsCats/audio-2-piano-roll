/**
 * A star for the site's code on GitHub: asked once per browser, after a few songs (reminder.ts), or in the thank-you of a
 * review someone just sent (TellBox.tsx), whichever comes first.
 */
import { Star } from 'lucide-react';
import { SOURCE_REPO_URL } from '../../lib/credits';
import { useLibrary } from '../../state/libraryStore';
import { useReminder } from './reminder';

/** songs of their own (not the demo) before asking for a star */
export const SONGS_BEFORE_STAR = 3;
const KEY = 'piano2vision-star-note';

export function starAsked(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true; // storage blocked: it would be asked every time
  }
}

export function rememberStarAsked(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* storage blocked */
  }
}

/** The reminder (in the app shell). It waits longer than the one for a review, which comes first. */
export function StarAsk() {
  const songs = useLibrary((s) => s.songs.filter((x) => x.source.kind !== 'demo').length);
  useReminder(KEY, songs >= SONGS_BEFORE_STAR, 6000, () => ({
    title: 'Do you like Piano2Vision?',
    body: 'It’s free and open source. If you use GitHub, a star helps other people find it.',
    actions: [
      { label: 'Star on GitHub', variant: 'primary', onClick: () => void window.open(SOURCE_REPO_URL, '_blank', 'noopener,noreferrer') },
      { label: 'No thanks', variant: 'ghost', onClick: () => undefined },
    ],
  }));
  return null;
}

/** Under the thank-you for a review. */
export function StarLine() {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-ink-700 bg-ink-850 p-4">
      <p className="text-[14px] leading-relaxed text-ink-200">Piano2Vision is free and open source. If you use GitHub, a star helps other people find it.</p>
      <a
        href={SOURCE_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="focus-ring inline-flex h-11 items-center justify-center gap-2 self-start rounded-xl border border-ink-600 px-4 text-[14px] font-semibold text-ink-50 hover:border-ink-500"
      >
        <Star size={16} /> Star on GitHub
      </a>
    </div>
  );
}
