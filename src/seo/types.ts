/**
 * Search-engine facts for one public page: what Google, AI assistants and link previews see. Used by
 * the browser (src/seo/RouteHead.tsx: the <head> while moving between pages) and by the build
 * (scripts/seo-prerender.ts: one HTML file per public page, readable without running JavaScript).
 *
 * Plain data only (no React, no browser APIs): the build imports it from vite.config.ts.
 */

export interface Faq {
  q: string;
  a: string;
}

export interface Step {
  name: string;
  text: string;
}

export interface Section {
  h2: string;
  /** paragraphs */
  body: string[];
  bullets?: string[];
  /** a comparison table: the first row is the header */
  table?: { caption: string; rows: string[][] };
  /** a closing note under the table or bullets */
  note?: string;
}

/**
 * What the converter on a page takes and gives (components/seo/QuickTool.tsx): a song to MIDI, sheet music, the
 * piano roll or a video; a recording to guitar tab; sheet music to MIDI; a MIDI file to a video.
 */
export type QuickToolKind = 'midi' | 'sheet' | 'roll' | 'video' | 'tab' | 'score-midi' | 'midi-video';

/** A page written for one kind of search ("mp3 to midi", "synthesia video maker", ...). */
export interface LandingPage {
  path: string;
  /** short name in link lists ("MP3 to MIDI") */
  nav: string;
  /** <title>, about 60 characters at most */
  title: string;
  /** meta description, about 155 characters at most */
  description: string;
  eyebrow: string;
  h1: string;
  /** the first paragraph: a direct, quotable answer to the search */
  answer: string;
  /** the converter on the page */
  tool: QuickToolKind;
  /** the link in the page's HTML before the app has loaded (scripts/seo-prerender.ts) */
  cta: { label: string; to: string };
  stepsTitle: string;
  steps: Step[];
  sections: Section[];
  faqs: Faq[];
  /** other landing pages to link to */
  related: string[];
}

/** <head> facts of a route. */
export interface RouteMeta {
  title: string;
  description: string;
  /** app-only pages (Studio, Library, Settings): kept out of search results */
  noindex?: boolean;
}
