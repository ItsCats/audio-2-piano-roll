/** After a few songs: what do you think of the site? The answer goes to the owner by email. Renders nothing itself. */
import { CONTACT_EMAIL } from '../../lib/site';
import { useLibrary } from '../../state/libraryStore';
import { toast } from '../../state/toastStore';
import { useReminder, writeMail } from './reminder';

/** songs of their own (not the demo) before asking */
export const SONGS_BEFORE_ASKING = 2;

export function ReviewNote() {
  const songs = useLibrary((s) => s.songs.filter((x) => x.source.kind !== 'demo').length);
  useReminder('piano2vision-review-note', songs >= SONGS_BEFORE_ASKING, 4000, () => ({
    title: 'What do you think of Piano2Vision?',
    body: `I’d love to hear what you like and what should be better. A short email is enough: ${CONTACT_EMAIL}`,
    actions: [
      { label: 'Write a review', variant: 'primary', onClick: () => writeMail(CONTACT_EMAIL, 'My review of Piano2Vision') },
      {
        label: 'Copy address',
        onClick: async () => {
          await navigator.clipboard.writeText(CONTACT_EMAIL).then(
            () => void toast.success('Address copied'),
            () => {},
          );
          return false;
        },
      },
      { label: 'No thanks', variant: 'ghost', onClick: () => undefined },
    ],
  }));
  return null;
}
