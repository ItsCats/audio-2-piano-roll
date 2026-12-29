/**
 * "What type of music is it?", on the card of a running import. Optional, one tap; only the type is counted
 * (lib/countUse.ts countMusic, Privacy page), and it is only asked where that count is allowed.
 */
import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { askingAllowed, countMusic, importKind } from '../../lib/countUse';
import { USE_KINDS, type MusicKind } from '../../lib/useKinds';
import type { ImportJob } from '../../state/importStore';

export const MUSIC_TEXT: Record<MusicKind, string> = {
  pop: 'Pop',
  rock: 'Rock & metal',
  classical: 'Classical',
  anime: 'Anime',
  game: 'Video games',
  film: 'Movies & TV',
  jazz: 'Jazz & blues',
  hiphop: 'Hip-hop & R&B',
  electronic: 'Electronic',
  folk: 'Folk & country',
  own: 'My own music',
  other: 'Something else',
};

const NEVER = 'piano2vision-no-music-question';
const never = (): boolean => {
  try {
    return localStorage.getItem(NEVER) === '1';
  } catch {
    return false;
  }
};

/** the imports already answered (the card is drawn again when someone comes back to the page) */
const answered = new Set<number>();

export function MusicQuestion({ job }: { job: Pick<ImportJob, 'id' | 'kind' | 'reanalyze'> }) {
  const [state, setState] = useState<'ask' | 'thanks' | 'off'>(() => (answered.has(job.id) || never() || !askingAllowed() || job.reanalyze || !importKind({ kind: job.kind }) ? 'off' : 'ask'));
  if (state === 'off') return null;
  if (state === 'thanks')
    return (
      <p className="mt-4 flex items-center gap-2 text-[13px] text-ink-200" role="status">
        <CheckCircle2 size={15} className="shrink-0 text-ok" /> Thanks! That helps to make the site better for that kind of music.
      </p>
    );
  return (
    <fieldset className="mt-4 rounded-xl border border-ink-700 bg-ink-900/60 p-3.5" data-testid="music-question">
      <legend className="sr-only">What type of music is it?</legend>
      <p aria-hidden className="text-[13.5px] font-medium text-ink-50">
        What type of music is it?
      </p>
      <p className="mt-0.5 text-[12px] leading-relaxed text-ink-300">Optional. Only the type is counted, never the song or who you are.</p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {USE_KINDS.music.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              answered.add(job.id);
              countMusic(k);
              setState('thanks');
            }}
            className="focus-ring h-9 rounded-full border border-ink-600 bg-ink-850 px-3.5 text-[13px] text-ink-100 hover:border-ink-500 hover:bg-ink-800"
          >
            {MUSIC_TEXT[k]}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.setItem(NEVER, '1');
          } catch {
            /* storage blocked: gone for this import only */
          }
          answered.add(job.id);
          setState('off');
        }}
        className="focus-ring mt-2 rounded px-1 py-1 text-[12px] text-ink-300 underline underline-offset-2 hover:text-ink-100"
      >
        Don’t ask again
      </button>
    </fieldset>
  );
}
