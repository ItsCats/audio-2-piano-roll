import { ArrowRight, Info } from 'lucide-react';
import { NEW_SITE_URL, isOldAddress } from '../lib/site';

/** Shown on Home at the old address: the site moved, and saved songs stay with the address they were saved on. */
export function MovedBanner({ host = typeof location !== 'undefined' ? location.hostname : '' }: { host?: string }) {
  if (!isOldAddress(host)) return null;
  return (
    <section
      role="region"
      aria-label="We moved"
      className="flex flex-col gap-3 rounded-2xl border border-accent-500/40 bg-accent-500/[0.1] p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5"
    >
      <Info size={20} className="shrink-0 text-accent-400" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-ink-50">Piano2Vision has moved to piano2vision.com</p>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-300">
          Songs you saved here stay on this address. To bring one along, open it, choose <b>Export → Project file</b>, then
          open that file on the new site.
        </p>
      </div>
      <a
        href={NEW_SITE_URL}
        className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg bg-accent-500 px-4 py-2 text-[14px] font-semibold text-[var(--on-accent)] hover:bg-accent-400 sm:self-auto"
      >
        Go to piano2vision.com <ArrowRight size={16} aria-hidden />
      </a>
    </section>
  );
}
