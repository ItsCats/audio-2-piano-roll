import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { installNewVersionReload } from './lib/newVersion';
import { installAnalytics } from './lib/analytics';
import { applySiteLook, forgetOldSkin } from './lib/siteLook';
import { applyReaderUrlFlags } from './lib/omr/homr/flags';
import { applyLookUrlFlag } from './lib/look';

// the site's look (lib/siteLook.ts), set before the first paint; never in the Studio
applySiteLook(window.location.pathname.startsWith('/studio'));
forgetOldSkin();

// ?gpu=off / ?gpu=on / ?gpu=auto and ?debug=reader for the sheet-music reader, kept while moving between pages
applyReaderUrlFlags(window.location.search);

// ?look=new / ?look=classic: the look being tried out on Home and the search pages (lib/look.ts)
applyLookUrlFlag(window.location.search);

// an open tab from before a deploy reloads once when a part of the app it needs is gone
installNewVersionReload();

// visit counts on piano2vision.com only (lib/analytics.ts, Privacy page)
if (!import.meta.env.DEV) installAnalytics();

// finished or cancelled video exports left in the browser's private storage by an earlier visit
// (videos are downloaded, not kept there); files another open tab still uses are left alone
setTimeout(() => void import('./lib/export/exportFiles').then((m) => m.cleanupExportFiles()).catch(() => {}), 5000);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.DEV) {
  // handy for debugging and used by the E2E tests
  void import('./state/playback').then((m) => Object.assign(window, { __pv: { getPlayer: m.getPlayer, peekPlayer: m.peekPlayer, audioStatus: m.useAudioStatus } }));
  void import('./state/studioStore').then((m) => Object.assign(window, { __studio: m.useStudio }));
  void import('./state/guitarUi').then((m) => Object.assign(window, { __guitarUi: m.useGuitarUi }));
}
if (import.meta.env.DEV) void import('./state/settingsStore').then((m) => Object.assign(window, { __settings: m.useSettings }));
