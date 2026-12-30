/**
 * In Japanese and Korean only: the owner would like manga recommendations. A button on the card of a running import and
 * a reminder (reminder.ts, once per browser) open a small text box; what is written goes to the owner's admin page
 * (POST /api/manga, netlify/share/manga.ts). The dialog lives in the app shell, so it stays open, with the text, when
 * the import finishes and the Studio opens.
 */
import { useState, type FormEvent } from 'react';
import { BookOpen, CheckCircle2, Loader2 } from 'lucide-react';
import { create } from 'zustand';
import { lang } from '../../i18n';
import { MANGA_MAX_CHARS } from '../../lib/mangaLimits';
import { Button, Modal } from '../ui';
import { useReminder } from './reminder';

/** the page is read first */
const WAIT_MS = 8000;
const NOTE_KEY = 'piano2vision-manga-note';
const SENT_KEY = 'piano2vision-manga-sent';

interface Words {
  button: string;
  title: string;
  text: string;
  open: string;
  close: string;
  label: string;
  hint: string;
  private: string;
  send: string;
  thanks: string;
  failed: string;
}

const WORDS: Partial<Record<string, Words>> = {
  ja: {
    button: 'おすすめの漫画を教える',
    title: 'おすすめの漫画を教えてください！',
    text: 'このサイトの作者は、次に読む漫画を探しています。好きな作品があれば、気軽に教えてください。',
    open: '教える',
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
    close: '닫기',
    label: '추천하는 만화',
    hint: '만화나 웹툰 제목 (추천하는 이유도 좋아요)',
    private: '익명으로 사이트를 만든 사람에게만 전달됩니다. 이름이나 연락처는 적지 마세요.',
    send: '보내기',
    thanks: '감사합니다! 꼭 읽어 볼게요.',
    failed: '보내지 못했습니다. 잠시 후 다시 시도해 주세요.',
  },
};

const wasSent = (): boolean => {
  try {
    return localStorage.getItem(SENT_KEY) === '1';
  } catch {
    return false;
  }
};

const useMangaAsk = create<{ open: boolean; sent: boolean; set: (s: { open?: boolean; sent?: boolean }) => void }>((set) => ({ open: false, sent: wasSent(), set }));

/** On the card of a running import, until one was sent. */
export function MangaButton() {
  const w = WORDS[lang()];
  const { sent, set } = useMangaAsk();
  if (!w || sent) return null;
  return (
    <Button size="sm" onClick={() => set({ open: true })} icon={<BookOpen size={15} />} data-testid="manga-button">
      {w.button}
    </Button>
  );
}

export function MangaAsk() {
  const w = WORDS[lang()];
  const { open, sent, set } = useMangaAsk();
  const [text, setText] = useState('');
  const [state, setState] = useState<'write' | 'sending' | 'failed'>('write');
  useReminder(NOTE_KEY, !!w && !sent && !open, WAIT_MS, () => ({
    title: w!.title,
    body: w!.text,
    actions: [
      { label: w!.open, variant: 'primary', onClick: () => set({ open: true }) },
      { label: w!.close, variant: 'ghost', onClick: () => undefined },
    ],
  }));
  if (!w) return null;
  const close = () => set({ open: false });
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || state === 'sending') return;
    setState('sending');
    try {
      const res = await fetch('/api/manga', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.trim(), lang: lang() }),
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
      localStorage.setItem(SENT_KEY, '1');
      localStorage.setItem(NOTE_KEY, '1');
    } catch {
      /* storage blocked: asked again on the next visit */
    }
    setState('write');
    set({ sent: true });
  };
  return (
    <Modal open={open} onClose={close} title={w.title}>
      {sent ? (
        <div className="flex flex-col gap-4 p-5">
          <p className="flex items-center gap-2 text-[15px] text-ink-50" role="status">
            <CheckCircle2 size={18} className="shrink-0 text-ok" /> {w.thanks}
          </p>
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
            maxLength={MANGA_MAX_CHARS}
            rows={3}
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
