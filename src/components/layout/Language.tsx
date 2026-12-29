/** The site's language: a picker (sidebar, Home, Settings) and an offer to people whose browser is in another one. */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Globe, X } from 'lucide-react';
import { LANGS, browserLang, chooseLang, chosenLang, inLang, lang, type Lang } from '../../i18n';
import { useImport } from '../../state/importStore';
import { cn } from '../ui';

/** Changing the language loads the page again (src/i18n/index.ts), at the same address in the other language. */
function open(l: Lang, path: string): void {
  chooseLang(l);
  window.location.assign(`${inLang(path, l)}${window.location.search}${window.location.hash}`);
}

export function LanguagePicker({ className }: { className?: string }) {
  const { pathname } = useLocation();
  const importing = useImport((s) => !!s.job && s.job.stage !== 'done' && s.job.stage !== 'error');
  return (
    <label className={cn('flex items-center gap-2 text-[13px] text-ink-300', className)} title={importing ? 'You can change the language when the import is done.' : undefined}>
      <Globe size={15} aria-hidden className="shrink-0" />
      <span className="sr-only">Language</span>
      <select
        value={lang()}
        disabled={importing}
        onChange={(e) => open(e.target.value as Lang, pathname)}
        data-testid="language"
        className="focus-ring h-9 min-w-0 rounded-lg border border-ink-700 bg-ink-850 px-2 text-[16px] text-ink-100 disabled:opacity-60 md:text-[13px]"
      >
        {LANGS.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** in the language offered, so whoever needs it can read it */
const OFFER: Record<Exclude<Lang, 'en'>, { text: string; go: string; close: string }> = {
  ja: { text: 'このサイトは日本語でご利用いただけます。', go: '日本語で見る', close: '閉じる' },
  es: { text: 'Este sitio está disponible en español.', go: 'Ver en español', close: 'Cerrar' },
  de: { text: 'Diese Website gibt es auch auf Deutsch.', go: 'Auf Deutsch ansehen', close: 'Schließen' },
  fr: { text: 'Ce site est disponible en français.', go: 'Voir en français', close: 'Fermer' },
  pt: { text: 'Este site está disponível em português.', go: 'Ver em português', close: 'Fechar' },
  ko: { text: '이 사이트를 한국어로 이용할 수 있습니다.', go: '한국어로 보기', close: '닫기' },
};

export function LanguageOffer() {
  const { pathname } = useLocation();
  const [offer, setOffer] = useState<Exclude<Lang, 'en'> | null>(() => {
    if (lang() !== 'en' || chosenLang() || /^\/(admin|s|studio)(\/|$)/.test(pathname)) return null;
    const b = browserLang(navigator.languages ?? [navigator.language]);
    return b === 'en' ? null : b;
  });
  const busy = useImport((s) => !!s.job && s.job.stage !== 'done' && s.job.stage !== 'error');
  if (!offer || busy) return null;
  const o = OFFER[offer];
  return (
    <div lang={offer} data-testid="language-offer" className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 border-b border-ink-700 bg-ink-850 px-3 py-2 text-[14px] text-ink-100">
      <span>{o.text}</span>
      <span className="flex items-center gap-1">
        <button type="button" onClick={() => open(offer, pathname)} className="focus-ring h-9 rounded-lg px-3 font-semibold text-accent-400">
          {o.go}
        </button>
        <button
          type="button"
          aria-label={o.close}
          onClick={() => {
            chooseLang('en');
            setOffer(null);
          }}
          className="focus-ring flex h-9 w-9 items-center justify-center rounded-lg text-ink-300"
        >
          <X size={16} />
        </button>
      </span>
    </div>
  );
}
