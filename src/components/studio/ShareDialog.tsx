/**
 * "Share sheet music": uploads the open song's notes and sheet (src/lib/share) and gives a short link
 * (/s/:id) that opens the sheet music for anyone. Says first what is uploaded and asks the sharer to
 * confirm they may share it (Terms). Links made here are remembered on this device with their
 * delete tokens, so they can be deleted later (here, or in Settings → My shared links).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Link2, Loader2 } from 'lucide-react';
import { Button, Modal } from '../ui';
import { useStudio } from '../../state/studioStore';
import { createShare, myShares, onMySharesChange, rememberShare, type MyShare } from '../../lib/share/api';
import { songToSharePayload } from '../../lib/share/payload';
import { ShareLinkRow } from '../share/ShareLinkRow';
import { levelName } from '../../lib/songs';

export function ShareDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const song = useStudio((s) => s.song);
  const difficulty = useStudio((s) => s.difficulty);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [links, setLinks] = useState<MyShare[]>([]);

  useEffect(() => {
    if (!open || !song) return;
    const load = () => setLinks(myShares().filter((s) => s.songId === song.id));
    load();
    setError(null);
    setMade(null);
    return onMySharesChange(load);
  }, [open, song]);

  if (!song) return null;
  const notes = song.arrangements[difficulty].notes.length;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = songToSharePayload(song, difficulty);
      const r = await createShare(payload);
      rememberShare({ ...r, title: song.title, songId: song.id, level: difficulty, created: Date.now() });
      setMade(r.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const newest = made ? links.find((l) => l.id === made) : undefined;
  const older = links.filter((l) => l.id !== made);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share sheet music"
      footer={
        newest ? (
          <Button size="sm" variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={busy ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />}
              onClick={() => void create()}
              disabled={!agreed || busy || !notes}
              data-testid="share-create"
            >
              Create link
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4 p-5 text-[13px] leading-relaxed text-ink-200">
        {newest ? (
          <>
            <p className="text-ink-100">
              Your link is ready. Put it in a video description or a comment, or send it to a friend. It opens the sheet music of <b>{song.title || 'Untitled'}</b> ({levelName(difficulty)}), where anyone can play it, download it and open it to edit.
            </p>
            <ShareLinkRow share={newest} onDeleted={() => setMade(null)} />
            <p className="text-[12px] text-ink-400">
              Later edits to the song don’t change this link: share again to post a new version. You can delete it any time here or in{' '}
              <Link to="/settings#shared-links" className="text-accent-400 hover:underline" onClick={onClose}>
                Settings → My shared links
              </Link>
              .
            </p>
          </>
        ) : (
          <>
            <p className="text-ink-100">
              Get a short link to the sheet music of <b>{song.title || 'Untitled'}</b>. It opens on <b>{levelName(difficulty)}</b>, and visitors can play it, switch levels, download the PDF, MIDI
              or MusicXML, and open it in their own Studio to edit.
            </p>
            <div className="rounded-xl border border-ink-700 bg-ink-900/60 p-3">
              <p className="font-medium text-ink-50">What gets uploaded</p>
              <p className="mt-1">
                The notes and sheet music of this song (all levels, with your edits), its tempo and key, and its title{song.artist ? ' and artist' : ''}. Not the audio, recordings, videos or pictures.{' '}
                <b>Anyone with the link can see it.</b>
              </p>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-[3px] h-4 w-4 shrink-0 accent-[var(--color-accent-500)]"
                data-testid="share-agree"
              />
              <span>
                I have the right to share this, or I accept that it will be removed if the copyright owner asks. See the{' '}
                <Link to="/terms#share-links" className="text-accent-400 hover:underline" onClick={onClose}>
                  Terms
                </Link>
                .
              </span>
            </label>
            {!notes && <p className="text-warn">This level has no notes to share.</p>}
            {error && (
              <p className="text-bad" role="alert">
                {error}
              </p>
            )}
          </>
        )}
        {older.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-[12px] font-medium text-ink-300">Earlier links to this song</p>
            {older.map((l) => (
              <ShareLinkRow key={l.id} share={l} />
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
