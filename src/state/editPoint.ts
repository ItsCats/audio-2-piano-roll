/** "Here" in the piano roll's Edit mode: the first picked note, else the line above the keys (where the song stands). */
import { snapTime } from '../lib/music/beats';
import { reachBefore } from '../lib/sheet/insertTime';
import { getPlayer } from './playback';
import { currentArrangement, useStudio } from './studioStore';
import { useTransport } from './transportStore';

/** Song time of "here" (s), on the grid when it snaps; null without a song. */
export function editPoint(): number | null {
  const st = useStudio.getState();
  const song = st.song;
  if (!song) return null;
  const tr = useTransport.getState();
  const snap = (t: number) => Math.max(0, snapTime(song.tempo.beats, song.tempo.bpm, t, tr.gridDivision));
  const picked = currentArrangement(st)?.notes.filter((n) => st.selection.has(n.id)) ?? [];
  if (!picked.length) return tr.snap ? snap(getPlayer().getTime()) : getPlayer().getTime();
  // (a note played a hair off the grid: the grid line it belongs to, never one after it)
  const first = Math.min(...picked.map((n) => n.start));
  const line = snap(first);
  return first >= line - 0.9 * reachBefore(song, line) && Math.abs(line - first) < 0.06 ? line : first;
}

/** Ids of every note of this level from "here" on. */
export function notesFrom(): number[] {
  const st = useStudio.getState();
  const at = editPoint();
  if (at === null || !st.song) return [];
  const from = at - reachBefore(st.song, at);
  return (currentArrangement(st)?.notes ?? []).filter((n) => n.start >= from).map((n) => n.id);
}
