import { useLayoutEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Home, Upload, Piano, Guitar, Library, Settings as SettingsIcon, Gauge, Heart, Code, MonitorPlay } from 'lucide-react';
import { YOUTUBE_CHANNEL_URL } from '../../lib/social';
import { SOURCE_CODE_LABEL, SOURCE_CODE_URL } from '../../lib/credits';
import { cn } from '../ui';
import { Toaster } from './Toaster';
import { useStudio } from '../../state/studioStore';
import { ImportStatusPill } from '../import/ImportStatusPill';
import { InterruptedImportNotice } from '../import/InterruptedImportNotice';
import { useStageFullscreen } from '../../state/fullscreenStore';
import { useSettings } from '../../state/settingsStore';
import { applySiteLook } from '../../lib/siteLook';
import { useGuitarUi } from '../../state/guitarUi';
import { useImport } from '../../state/importStore';
import { hasGuitarPart } from '../../lib/guitar/sanitize';
import { RouteHead } from '../../seo/RouteHead';
import { say } from '../../i18n';
import { LanguageOffer, LanguagePicker } from './Language';
import { StarAsk } from './StarAsk';
import { TellBox } from './TellBox';

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      {!compact && (
        <span className="text-[15px] font-semibold tracking-tight text-ink-50">
          Piano<span className="text-accent-400">2Vision</span>
        </span>
      )}
    </div>
  );
}

export function AppShell() {
  const songId = useStudio((s) => s.song?.id);
  const location = useLocation();
  const inStudio = location.pathname.startsWith('/studio');
  // the site's look (light, or dark in dark mode); the Studio keeps its own dark look
  useLayoutEffect(() => applySiteLook(inStudio), [inStudio]);
  // the Studio's full screen: hide the app's navigation (sidebar, bottom tabs)
  const chromeHidden = useStageFullscreen((s) => s.mode !== 'off');
  // editing the sheet music on a phone: the bottom tabs make room for the music (back when Edit is off)
  const editing = useStudio((s) => s.editMode);
  const sheetView = useSettings((s) => s.sheet.view === 'sheet');
  const sheetEditing = editing && sheetView && inStudio;
  // guitar mode: in the Studio, the Guitar view of a song with a guitar part; elsewhere, Guitar picked on
  // the Import page ("What do you want to learn?")
  const guitarViewOn = useGuitarUi((s) => s.view);
  const songHasGuitar = useStudio((s) => hasGuitarPart(s.song));
  const guitarPicked = useImport((s) => s.prefs.guitar?.on === true);
  const guitarMode = inStudio ? guitarViewOn && songHasGuitar : guitarPicked;
  const studioLabel = guitarMode ? 'Guitar Studio' : 'Piano Studio';
  const nav = [
    { to: '/', label: 'Home', short: 'Home', icon: Home, end: true },
    { to: '/import', label: 'Import Music', short: 'Import', icon: Upload },
    { to: songId ? `/studio/${songId}` : '/studio', label: studioLabel, short: 'Studio', icon: guitarMode ? Guitar : Piano, studio: true },
    { to: '/library', label: 'My Library', short: 'Library', icon: Library },
    { to: '/settings', label: 'Settings', short: 'Settings', icon: SettingsIcon },
  ];
  return (
    <div className="flex h-dvh w-full flex-col md:flex-row">
      <aside
        className={cn(
          'hidden shrink-0 flex-col border-r border-ink-800 bg-ink-900/80',
          !chromeHidden && 'md:flex',
          inStudio ? 'w-[68px] items-center' : 'w-[232px]',
        )}
      >
        <div className={cn('flex h-16 items-center', inStudio ? 'justify-center' : 'px-5')}>
          <Logo compact={inStudio} />
        </div>
        <nav className={cn('flex flex-1 flex-col gap-1', inStudio ? 'px-2' : 'px-3')} aria-label="Main">
          {nav.map(({ to, label, icon: Icon, end, studio }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={label}
              className={({ isActive }) =>
                cn(
                  'focus-ring flex h-10 items-center gap-3 rounded-[10px] text-[13.5px] font-medium transition-colors',
                  inStudio ? 'w-11 justify-center' : 'px-3',
                  isActive || (studio && inStudio)
                    ? 'bg-ink-750 text-ink-50 shadow-[inset_0_0_0_1px_var(--color-ink-700)]'
                    : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100',
                )
              }
            >
              <Icon size={18} strokeWidth={1.8} />
              {!inStudio && <span>{label}</span>}
            </NavLink>
          ))}
        </nav>
        {!inStudio && (
          <div className="px-4 pb-4">
            <ImportStatusPill />
            <NavLink
              to="/accuracy"
              className={({ isActive }) =>
                cn('focus-ring mt-3 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px]', isActive ? 'bg-ink-800 text-ink-50' : 'text-ink-300 hover:text-ink-100')
              }
            >
              <Gauge size={14} /> How accurate is it?
            </NavLink>
            <a
              href={YOUTUBE_CHANNEL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="focus-ring mt-0.5 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-ink-300 hover:text-ink-100"
            >
              <MonitorPlay size={14} /> Tutorials on YouTube
            </a>
            <NavLink
              to="/credits"
              className={({ isActive }) =>
                cn('focus-ring mt-0.5 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px]', isActive ? 'bg-ink-800 text-ink-50' : 'text-ink-300 hover:text-ink-100')
              }
            >
              <Heart size={14} /> Credits &amp; licenses
            </NavLink>
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="focus-ring mt-0.5 flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-ink-300 hover:text-ink-100"
            >
              <Code size={14} /> {say(SOURCE_CODE_LABEL)}
            </a>
            <LanguagePicker className="mt-2 px-2" />
            <p className="mt-2 flex flex-wrap gap-x-1.5 px-2 text-[11.5px] text-ink-400">
              <NavLink to="/privacy" className="focus-ring rounded hover:text-ink-100">Privacy</NavLink>
              <span aria-hidden="true">·</span>
              <NavLink to="/terms" className="focus-ring rounded hover:text-ink-100">Terms</NavLink>
              <span aria-hidden="true">·</span>
              <NavLink to="/copyright" className="focus-ring rounded hover:text-ink-100">Copyright</NavLink>
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-400">
              Your songs are saved on this device. They aren’t uploaded unless you share a link.
            </p>
          </div>
        )}
      </aside>
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <LanguageOffer />
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <Outlet />
        </div>
      </main>
      {/* mobile bottom navigation */}
      <nav className={cn('h-14 shrink-0 items-stretch border-t border-ink-800 bg-ink-900 md:hidden', chromeHidden || sheetEditing ? 'hidden' : 'flex')} aria-label="Main">
        {nav.map(({ to, label, short, icon: Icon, end }) => (
          <NavLink
            key={label}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn('flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium', isActive ? 'text-accent-300' : 'text-ink-300')
            }
          >
            <Icon size={19} strokeWidth={1.8} />
            <span>{short}</span>
          </NavLink>
        ))}
      </nav>
      <Toaster />
      <InterruptedImportNotice />
      <TellBox kind="review" />
      <TellBox kind="manga" />
      <StarAsk />
      <RouteHead />
    </div>
  );
}
