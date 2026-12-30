/** /admin, "Reviews" and "Manga": what people typed in on the site (components/layout/TellBox.tsx), newest first. */
import { useCallback, useEffect, useState } from 'react';
import { Languages, Loader2, Trash2 } from 'lucide-react';
import { Badge, Button, cn } from '../ui';
import type { MessageKind } from '../../lib/messageKinds';
import type { AdminApi, Message } from '../../lib/share/admin';

const LANGUAGE: Record<string, string> = { en: 'English', ja: 'Japanese', es: 'Spanish', de: 'German', fr: 'French', pt: 'Portuguese', ko: 'Korean' };
const TITLE: Record<MessageKind, string> = { review: 'Reviews', manga: 'Manga recommendations' };
const EMPTY: Record<MessageKind, string> = {
  review: 'None yet. Visitors are asked after their second song.',
  manga: 'None yet. Visitors on the Japanese and Korean pages are asked.',
};
const big = 'h-11 px-4 text-[15px]';

/** the owner reads English: one tap opens the text in Google Translate */
const translateUrl = (m: Message): string => `https://translate.google.com/?sl=${encodeURIComponent(m.lang)}&tl=en&op=translate&text=${encodeURIComponent(m.text)}`;

export function MessagesPanel({ kind, api, onDelete }: { kind: MessageKind; api: AdminApi; onDelete: (m: Message, done: () => void) => void }) {
  const [list, setList] = useState<Message[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      setList((await api.messages(kind)).messages);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t load the list.');
    }
  }, [api, kind]);
  useEffect(() => void load(), [load]);
  return (
    <section aria-labelledby="messages-h" className="flex flex-col gap-3">
      <h2 id="messages-h" className="text-[18px] font-semibold text-ink-50">
        {TITLE[kind]}{list?.length ? ` (${list.length})` : ''}
      </h2>
      {error && (
        <p className="text-[14.5px] text-bad" role="alert">
          {error}
        </p>
      )}
      {!list && !error && (
        <div className="flex justify-center py-10 text-ink-300">
          <Loader2 className="animate-spin" size={22} aria-label="Loading" />
        </div>
      )}
      {list && !list.length && <p className="panel p-6 text-center text-[15px] text-ink-300">{EMPTY[kind]}</p>}
      {list?.map((m) => (
        <article key={m.ref} className="panel flex flex-col gap-3 p-4" data-testid="message-card">
          <div className="flex items-center gap-2">
            <Badge>{LANGUAGE[m.lang] ?? m.lang}</Badge>
            <span className="ml-auto text-[13px] text-ink-400">{new Date(m.at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</span>
          </div>
          <p lang={m.lang} className="text-[16px] leading-relaxed break-words whitespace-pre-wrap text-ink-50">
            {m.text}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            {m.lang !== 'en' && (
              <a href={translateUrl(m)} target="_blank" rel="noopener noreferrer" className={cn('focus-ring inline-flex items-center justify-center gap-2 rounded-[10px] border border-ink-700 bg-ink-800 font-medium text-ink-100 hover:bg-ink-700', big)}>
                <Languages size={16} /> Translate
              </a>
            )}
            <Button className={big} variant="subtle" icon={<Trash2 size={16} />} onClick={() => onDelete(m, () => void load())}>
              Delete
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
}
