import type { Faq } from '../../seo/types';
import { newLookOn } from '../../lib/look';

/** Common questions, all answers visible (the same text as the page's FAQ structured data). */
export function Faqs({ faqs, title = 'Questions people ask' }: { faqs: Faq[]; title?: string }) {
  return (
    <section>
      <h2 className={newLookOn() ? 'text-[24px] leading-tight text-ink-50' : 'text-[19px] font-semibold tracking-tight text-ink-50'}>{title}</h2>
      <dl className="mt-3 flex flex-col gap-4">
        {faqs.map((f) => (
          <div key={f.q}>
            <dt className={newLookOn() ? 'text-[15px] font-medium text-ink-50' : 'text-[15px] font-semibold text-ink-100'}>{f.q}</dt>
            <dd className={newLookOn() ? 'mt-1 text-[15px] leading-[24px] text-ink-300' : 'mt-1 text-[14.5px] leading-relaxed text-ink-300'}>{f.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
