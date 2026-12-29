/**
 * In Japanese and Korean only: the owner would like manga recommendations. A reminder
 * (reminder.ts), once per browser. Renders nothing itself.
 */
import { lang } from '../../i18n';
import { CONTACT_EMAIL } from '../../lib/site';
import { useReminder, writeMail } from './reminder';

/** the page is read first */
const WAIT_MS = 8000;

const NOTE: Partial<Record<string, { title: string; text: string; send: string; close: string; subject: string }>> = {
  ja: {
    title: 'おすすめの漫画を教えてください！',
    text: 'このサイトの作者は、次に読む漫画を探しています。好きな作品があれば、メールで気軽に教えてください。',
    send: 'メールで教える',
    close: '閉じる',
    subject: 'おすすめの漫画',
  },
  ko: {
    title: '재미있는 만화를 추천해 주세요!',
    text: '이 사이트를 만든 사람이 다음에 읽을 만화를 찾고 있습니다. 좋아하는 작품이 있다면 이메일로 편하게 알려 주세요.',
    send: '이메일로 추천하기',
    close: '닫기',
    subject: '만화 추천',
  },
};

export function MangaNote() {
  const n = NOTE[lang()];
  useReminder('piano2vision-manga-note', !!n, WAIT_MS, () => ({
    title: n!.title,
    body: `${n!.text} ${CONTACT_EMAIL}`,
    actions: [
      { label: n!.send, variant: 'primary', onClick: () => writeMail(CONTACT_EMAIL, n!.subject) },
      { label: n!.close, variant: 'ghost', onClick: () => undefined },
    ],
  }));
  return null;
}
