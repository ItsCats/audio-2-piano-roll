/** An address the app doesn't have (the server answers 404 for it too, netlify.toml). */
import { Link } from 'react-router-dom';
import { LANDING_PAGES } from '../seo/catalog';

export default function NotFoundPage() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-5 px-5 py-12 md:px-10">
        <h1 className="text-[28px] font-semibold tracking-tight text-ink-50">This page doesn’t exist</h1>
        <p className="text-[14.5px] leading-relaxed text-ink-300">
          The link may be old or mistyped. Start from the{' '}
          <Link to="/" className="text-accent-400 hover:text-accent-300">
            home page
          </Link>{' '}
          or{' '}
          <Link to="/import" className="text-accent-400 hover:text-accent-300">
            import a song
          </Link>
          .
        </p>
        <ul className="flex flex-col gap-1.5 text-[14px]">
          {LANDING_PAGES.map((p) => (
            <li key={p.path}>
              <Link to={p.path} className="text-accent-400 hover:text-accent-300">
                {p.h1}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
