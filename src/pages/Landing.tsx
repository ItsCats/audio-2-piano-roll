/**
 * The pages written for one kind of search (/audio-to-piano-roll, /mp3-to-midi, ...): a direct
 * answer, the steps, details and common questions, with a way straight into the app. The text lives
 * in src/seo/catalog.ts and is also put into the HTML at build time (scripts/seo-prerender.ts).
 */
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, MonitorPlay, Upload } from 'lucide-react';
import { LANDING_PAGES } from '../seo/catalog';
import { YOUTUBE_DEMO_URL } from '../lib/social';
import { HomePage } from './Home';
import { Faqs } from '../components/seo/Faqs';
import { newLookOn } from '../lib/look';
import type { LandingPage as Page } from '../seo/types';

export function LandingPage() {
  const { pathname } = useLocation();
  const p = LANDING_PAGES.find((x) => x.path === pathname.replace(/\/+$/, ''));
  if (!p) return <HomePage />;
  const related = p.related.map((r) => LANDING_PAGES.find((x) => x.path === r)).filter((x) => !!x);
  if (newLookOn()) return <LandingNew p={p} related={related} />;
  return (
    <div className="h-full overflow-y-auto">
      <article className="mx-auto flex max-w-3xl flex-col gap-9 px-5 py-8 md:px-10 md:py-12">
        <header className="animate-fade-in">
          <p className="text-[12px] font-semibold tracking-[0.14em] text-accent-400 uppercase">{p.eyebrow}</p>
          <h1 className="mt-3 text-[30px] leading-[1.15] font-semibold tracking-tight text-ink-50 md:text-[38px]">{p.h1}</h1>
          <p className="mt-4 text-[15.5px] leading-relaxed text-ink-200">{p.answer}</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link
              to={p.cta.to}
              className="focus-ring inline-flex h-11 items-center gap-2 rounded-[10px] bg-accent-500 px-5 text-[14.5px] font-semibold text-white hover:bg-accent-400"
            >
              <Upload size={17} /> {p.cta.label}
            </Link>
            <a href={YOUTUBE_DEMO_URL} target="_blank" rel="noopener noreferrer" className="focus-ring inline-flex items-center gap-1.5 rounded text-[13.5px] text-accent-400 hover:text-accent-300">
              <MonitorPlay size={16} /> Watch the 2-minute demo
            </a>
          </div>
        </header>

        <section>
          <h2 className="text-[19px] font-semibold tracking-tight text-ink-50">{p.stepsTitle}</h2>
          <ol className="mt-3 flex flex-col gap-3">
            {p.steps.map((s, i) => (
              <li key={s.name} id={`step-${i + 1}`} className="flex gap-3 rounded-xl border border-ink-800 bg-ink-900/50 p-4">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-800 text-[13px] font-semibold text-accent-300">{i + 1}</span>
                <span className="text-[14px] leading-relaxed text-ink-300">
                  <strong className="font-semibold text-ink-100">{s.name}.</strong> {s.text}
                </span>
              </li>
            ))}
          </ol>
        </section>

        {p.sections.map((s) => (
          <section key={s.h2}>
            <h2 className="text-[19px] font-semibold tracking-tight text-ink-50">{s.h2}</h2>
            {s.body.map((b) => (
              <p key={b} className="mt-2 text-[14.5px] leading-relaxed text-ink-300">
                {b}
              </p>
            ))}
            {s.bullets && (
              <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-[14.5px] leading-relaxed text-ink-300 marker:text-ink-500">
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            {s.table && <CompareTable table={s.table} />}
            {s.note && <p className="mt-2 text-[12.5px] leading-relaxed text-ink-400">{s.note}</p>}
          </section>
        ))}

        <Faqs faqs={p.faqs} />

        {related.length > 0 && (
          <section>
            <h2 className="text-[19px] font-semibold tracking-tight text-ink-50">Related</h2>
            <ul className="mt-2 flex flex-col gap-1.5">
              {related.map((r) => (
                <li key={r.path}>
                  <Link to={r.path} className="focus-ring inline-flex items-center gap-1.5 rounded text-[14px] text-accent-400 hover:text-accent-300">
                    {r.h1} <ArrowRight size={14} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </div>
  );
}

/**
 * The look being tried out (src/lib/look.ts): quiet type and hairlines, and the steps numbered on
 * small piano keys.
 */
function LandingNew({ p, related }: { p: Page; related: Page[] }) {
  const h2 = 'text-[24px] leading-tight text-ink-50';
  return (
    <div className="h-full overflow-y-auto">
      <article className="mx-auto flex max-w-3xl flex-col gap-12 px-5 py-8 md:gap-16 md:px-10 md:py-16">
        <header className="animate-fade-in">
          <p className="text-[14px] text-ink-400">{p.eyebrow}</p>
          <h1 className="mt-3 text-[36px] leading-[1.08] tracking-[-0.02em] text-ink-50 md:text-[48px]">{p.h1}</h1>
          <p className="mt-5 text-[17px] leading-[28px] text-ink-200">{p.answer}</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link
              to={p.cta.to}
              className="focus-ring inline-flex h-11 items-center gap-2 rounded-xl bg-accent-500 px-5 text-[15px] font-medium text-[var(--on-accent)] transition-colors duration-150 hover:bg-accent-400"
            >
              <Upload size={18} strokeWidth={1.5} /> {p.cta.label}
            </Link>
            <a
              href={YOUTUBE_DEMO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="focus-ring inline-flex items-center gap-2 rounded text-[14px] text-ink-300 transition-colors hover:text-ink-50"
            >
              <MonitorPlay size={16} strokeWidth={1.5} className="text-ink-400" /> Watch the 2-minute demo
            </a>
          </div>
        </header>

        <section>
          <h2 className={h2}>{p.stepsTitle}</h2>
          <ol className="mt-4 border-t border-ink-700">
            {p.steps.map((s, i) => (
              <li key={s.name} id={`step-${i + 1}`} className="flex gap-4 border-b border-ink-700 py-4">
                <KeyNumber n={i + 1} />
                <span className="text-[15px] leading-[24px] text-ink-300">
                  <span className="font-medium text-ink-50">{s.name}.</span> {s.text}
                </span>
              </li>
            ))}
          </ol>
        </section>

        {p.sections.map((s) => (
          <section key={s.h2}>
            <h2 className={h2}>{s.h2}</h2>
            {s.body.map((b) => (
              <p key={b} className="mt-3 text-[15px] leading-[24px] text-ink-300">
                {b}
              </p>
            ))}
            {s.bullets && (
              <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-[15px] leading-[24px] text-ink-300 marker:text-ink-500">
                {s.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            {s.table && <CompareTable table={s.table} />}
            {s.note && <p className="mt-3 text-[13px] leading-[20px] text-ink-400">{s.note}</p>}
          </section>
        ))}

        <Faqs faqs={p.faqs} />

        {related.length > 0 && (
          <section>
            <h2 className={h2}>Related</h2>
            <ul className="mt-4 border-t border-ink-700">
              {related.map((r) => (
                <li key={r.path} className="border-b border-ink-700">
                  <Link to={r.path} className="focus-ring group -mx-3 flex items-center justify-between gap-3 rounded-[10px] px-3 py-3 text-[15px] text-ink-100 transition-colors duration-150 hover:bg-ink-800">
                    {r.h1} <ArrowRight size={16} strokeWidth={1.5} className="shrink-0 text-ink-400 transition-colors group-hover:text-ink-100" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </div>
  );
}

/** a step number on a small white piano key (the look's one signature detail) */
function KeyNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-6 shrink-0 items-end justify-center rounded-b-[4px] border border-ink-600 bg-ink-850 pb-1 font-mono text-[12px] text-ink-300 tabular-nums shadow-[inset_0_-3px_0_var(--color-ink-750)]"
    >
      {n}
    </span>
  );
}

function CompareTable({ table }: { table: { caption: string; rows: string[][] } }) {
  const [head, ...rows] = table.rows;
  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-ink-800">
      <table className="w-full min-w-[640px] text-left text-[13px] text-ink-300">
        <caption className="px-3 pt-3 pb-2 text-left text-[12.5px] text-ink-400">{table.caption}</caption>
        <thead>
          <tr>
            {head.map((c) => (
              <th key={c} scope="col" className="border-b border-ink-700 px-3 py-2 font-semibold text-ink-100">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className={r[0] === 'Piano2Vision' ? 'bg-accent-500/5' : undefined}>
              {r.map((c, i) =>
                i === 0 ? (
                  <th key={i} scope="row" className="border-b border-ink-800 px-3 py-2 font-medium text-ink-100">
                    {c}
                  </th>
                ) : (
                  <td key={i} className="border-b border-ink-800 px-3 py-2">
                    {c}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
