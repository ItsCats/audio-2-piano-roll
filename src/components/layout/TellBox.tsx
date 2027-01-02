/**
 * Writing to the owner without an email: a review of the site (after a few songs), and in Japanese and Korean a manga
 * recommendation (after the first). A button on the card of a running import and a reminder (reminder.ts, once per
 * browser) open a small text box; what is written goes to the owner's admin page (POST /api/message, netlify/share/messages.ts). The dialog
 * lives in the app shell, so it stays open, with the text, when the import finishes and the Studio opens.
 */
import { useState, type FormEvent } from 'react';
import { BookOpen, CheckCircle2, Loader2, MessageSquareText } from 'lucide-react';
import { create } from 'zustand';
import { lang } from '../../i18n';
import { MESSAGE_MAX_CHARS, type MessageKind } from '../../lib/messageKinds';
import { CONTACT_EMAIL } from '../../lib/site';
import { useLibrary } from '../../state/libraryStore';
import { Button, Modal } from '../ui';
import { useReminder } from './reminder';
import { rememberStarAsked, starAsked, StarLine } from './StarAsk';

/** songs of their own (not the demo) before asking: a manga after the first (they know the site by then), a review after two */
export const SONGS_BEFORE_ASKING: Record<MessageKind, number> = { review: 2, manga: 1 };

interface Words {
  /** on the import card */
  button: string;
  title: string;
  text: string;
  /** the reminder's buttons */
  open: string;
  no: string;
  close: string;
  label: string;
  hint: string;
  private: string;
  send: string;
  thanks: string;
  failed: string;
}

const REVIEW: Words = {
  button: 'Write a review',
  title: 'What do you think of Piano2Vision?',
  text: 'I’d love to hear what you like and what should be better.',
  open: 'Write a review',
  no: 'No thanks',
  close: 'Close',
  label: 'Your review',
  hint: 'What do you like? What should be better?',
  private: `This is anonymous and goes only to the person who made this site, so please leave out your name and contact details. Want an answer? Write to ${CONTACT_EMAIL} instead.`,
  send: 'Send',
  thanks: 'Thank you! Every review gets read.',
  failed: 'That didn’t go through. Wait a moment, then try again.',
};

/** only asked in these languages, so not part of the translations */
const MANGA: Partial<Record<string, Words>> = {
  ja: {
    button: 'おすすめの漫画を教える',
    title: 'おすすめの漫画を教えてください！',
    text: 'このサイトの作者は、次に読む漫画を探しています。好きな作品があれば、気軽に教えてください。',
    open: '教える',
    no: '閉じる',
    close: '閉じる',
    label: 'おすすめの漫画',
    hint: '漫画のタイトル（おすすめの理由もあればぜひ）',
    private: '匿名で作者だけに届きます。名前や連絡先は書かないでください。',
    send: '送る',
    thanks: 'ありがとうございます！読んでみます。',
    failed: '送れませんでした。少し待ってから、もう一度お試しください。',
  },
  ko: {
    button: '재미있는 만화 추천하기',
    title: '재미있는 만화를 추천해 주세요!',
    text: '이 사이트를 만든 사람이 다음에 읽을 만화를 찾고 있습니다. 좋아하는 작품이 있다면 편하게 알려 주세요.',
    open: '추천하기',
    no: '닫기',
    close: '닫기',
    label: '추천하는 만화',
    hint: '만화나 웹툰 제목 (추천하는 이유도 좋아요)',
    private: '익명으로 사이트를 만든 사람에게만 전달됩니다. 이름이나 연락처는 적지 마세요.',
    send: '보내기',
    thanks: '감사합니다! 꼭 읽어 볼게요.',
    failed: '보내지 못했습니다. 잠시 후 다시 시도해 주세요.',
  },
};

const KINDS: Record<MessageKind, { words: () => Words | undefined; icon: typeof BookOpen; wait: number }> = {
  review: { words: () => REVIEW, icon: MessageSquareText, wait: 4000 },
  manga: { words: () => MANGA[lang()], icon: BookOpen, wait: 2500 },
};

const noteKey = (kind: MessageKind) => `piano2vision-${kind}-note`;
const sentKey = (kind: MessageKind) => `piano2vision-${kind}-sent`;
const wasSent = (kind: MessageKind): boolean => {
  try {
    return localStorage.getItem(sentKey(kind)) === '1';
  } catch {
    return false;
  }
};

const useTell = create<{ open: MessageKind | null; sent: Record<MessageKind, boolean> }>(() => ({ open: null, sent: { review: wasSent('review'), manga: wasSent('manga') } }));
const openBox = (kind: MessageKind | null) => useTell.setState({ open: kind });

/** Whether this visitor can write one (never again once it is sent), and whether they have the songs to be asked for it. */
function useAsked(kind: MessageKind): { can: boolean; due: boolean } {
  const songs = useLibrary((s) => s.songs.filter((x) => x.source.kind !== 'demo').length);
  const sent = useTell((s) => s.sent[kind]);
  const can = !sent && !!KINDS[kind].words();
  return { can, due: can && songs >= SONGS_BEFORE_ASKING[kind] };
}

/** On the card of a running import (the manga one from the first import on: there is time while it works). */
export function TellButton({ kind }: { kind: MessageKind }) {
  const Icon = KINDS[kind].icon;
  const { can, due } = useAsked(kind);
  if (!(kind === 'manga' ? can : due)) return null;
  return (
    <Button size="sm" onClick={() => openBox(kind)} icon={<Icon size={15} />} data-testid={`${kind}-button`}>
      {KINDS[kind].words()!.button}
    </Button>
  );
}

/** The reminder and the dialog of one kind (in the app shell). */
export function TellBox({ kind }: { kind: MessageKind }) {
  const w = KINDS[kind].words();
  const { due } = useAsked(kind);
  const open = useTell((s) => s.open === kind);
  const sent = useTell((s) => s.sent[kind]);
  const [text, setText] = useState('');
  const [state, setState] = useState<'write' | 'sending' | 'failed'>('write');
  // the thank-you for a review also asks for a star, if that was never asked
  const [star, setStar] = useState(false);
  useReminder(
    noteKey(kind),
    due && !open,
    KINDS[kind].wait,
    () => ({
      title: w!.title,
      body: w!.text,
      actions: [
        { label: w!.open, variant: 'primary', onClick: () => openBox(kind) },
        { label: w!.no, variant: 'ghost', onClick: () => undefined },
      ],
    }),
    // (most people never leave the Studio again after their song)
    kind === 'manga',
  );
  if (!w) return null;
  const close = () => openBox(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || state === 'sending') return;
    setState('sending');
    try {
      const res = await fetch('/api/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, text: text.trim(), lang: lang() }),
        credentials: 'omit',
        // the site's address only, not the page's (a Studio address has the song's local ID in it)
        referrerPolicy: 'origin',
      });
      if (res.status !== 201) throw new Error(String(res.status));
    } catch {
      setState('failed');
      return;
    }
    try {
      localStorage.setItem(sentKey(kind), '1');
      localStorage.setItem(noteKey(kind), '1');
    } catch {
      /* storage blocked: asked again on the next visit */
    }
    if (kind === 'review' && !starAsked()) {
      setStar(true);
      rememberStarAsked();
    }
    setState('write');
    useTell.setState((s) => ({ sent: { ...s.sent, [kind]: true } }));
  };
  return (
    <Modal open={open} onClose={close} title={w.title}>
      {sent ? (
        <div className="flex flex-col gap-4 p-5">
          <p className="flex items-center gap-2 text-[15px] text-ink-50" role="status">
            <CheckCircle2 size={18} className="shrink-0 text-ok" /> {w.thanks}
          </p>
          {star && <StarLine />}
          <Button className="h-11 self-end px-5" onClick={close}>
            {w.close}
          </Button>
        </div>
      ) : (
        <form onSubmit={(e) => void send(e)} className="flex flex-col gap-3 p-5">
          <p className="text-[14px] leading-relaxed text-ink-200">{w.text}</p>
          <textarea
            aria-label={w.label}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MESSAGE_MAX_CHARS[kind]}
            rows={kind === 'review' ? 5 : 3}
            autoFocus
            placeholder={w.hint}
            className="focus-ring w-full resize-none rounded-xl border border-ink-600 bg-ink-850 px-3.5 py-2.5 text-[16px] text-ink-50 placeholder:text-ink-400"
          />
          <p className="text-[12.5px] leading-relaxed text-ink-300">{w.private}</p>
          {state === 'failed' && (
            <p className="text-[13.5px] text-bad" role="alert">
              {w.failed}
            </p>
          )}
          <Button type="submit" variant="primary" className="h-11 self-end px-6" disabled={!text.trim() || state === 'sending'} icon={state === 'sending' ? <Loader2 size={16} className="animate-spin" /> : undefined}>
            {w.send}
          </Button>
        </form>
      )}
    </Modal>
  );
}
