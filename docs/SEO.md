# Search (SEO) and AI answers

How Piano2Vision is set up to be found on Google (including AI Overviews) and by AI assistants, and
what to keep in step when the app changes. Research: December 2026.

## What is in the code

- **One HTML file per public page, with its text in it** (`scripts/seo-prerender.ts`, run by
  `vite build`). Google can run JavaScript, but AI crawlers (ChatGPT, Claude, Perplexity) mostly
  don't, and before this every address returned the same empty page. The app replaces the text with
  the real page when it starts, so visitors and crawlers read the same words.
- **Page facts in one place:** `src/seo/catalog.ts` (titles, descriptions, Home's questions, the
  landing pages). The app (Home, `src/pages/Landing.tsx`, `src/seo/RouteHead.tsx`) and the build both
  read it.
- **Landing pages**, one per kind of search: `/audio-to-piano-roll`, `/piano-tutorial-video-maker`,
  `/mp3-to-midi`, `/audio-to-sheet-music`, `/sheet-music-to-midi`, `/midi-to-video`,
  `/audio-to-guitar-tab`, `/learn-piano-by-ear`, `/compare`. Each opens with a direct answer, then
  steps, details and the questions people search, as visible text.
- **Structured data (JSON-LD):** WebSite, Organization, WebApplication (price 0) and FAQPage on Home;
  WebPage, BreadcrumbList, HowTo and FAQPage on each landing page (`src/seo/jsonld.ts`). Google no
  longer shows FAQ/HowTo rich results for most sites, but the markup still describes the page.
- **Routing (`netlify.toml`):** public pages are files; Studio, Library and Settings get the bare app
  (`app.html`, `noindex`); any other address gets it with a real **404** status.
- **`sitemap.xml`** is written by the build from the same list; `robots.txt` allows all crawlers,
  AI crawlers named; `llms.txt` lists every page with the key facts; `og-image.png` is the link preview.

## Keywords behind the pages (US monthly searches, approximate)

| Page | Main searches |
|---|---|
| Home | song into piano (5.4k), song to piano (1.9k), song to piano notes converter, audio to piano roll, audio/mp3 to synthesia |
| /mp3-to-midi | mp3 to midi (6.6k), audio to midi (3.6–4.4k), mp3 to midi converter (1.6k), wav to midi (1.3k) |
| /audio-to-sheet-music | music to sheet (12.1k), audio / mp3 to sheet music (720 each) |
| /piano-tutorial-video-maker | synthesia piano (2.4–3.6k), how to make synthesia piano videos, piano tutorial video maker |
| /midi-to-video | midi visualizer (590), piano visualizer (260), midi to synthesia video |
| /sheet-music-to-midi | sheet music scanner (1.6k), sheet music to midi (880), pdf to midi (720) |
| /audio-to-guitar-tab | guitar tab generator (1.9–3.6k), mp3 to guitar tabs (210) |
| /learn-piano-by-ear | play piano by ear (390), learn a song on piano without sheet music |
| /compare | best free audio to midi converter, synthesia / anthemscore / piano2notes alternative |

**Where Google puts us** (Search Console, 28 days to 2026-12-29: 184 clicks, 1,175 impressions): Home is close for "music / song to piano notes"
(average position 7–10) and "song to piano" (14), so Home answers those: its title, the steps with pictures of the result
(`public/home`, from the Bach demo) and a "Turn any song into piano notes" link from every landing page. `/mp3-to-midi` is around
position 80: that needs links from other sites, not new words. "piano2vision" alone brought 80 clicks.

"synthesia" alone mostly means the AI-video company: always pair it with piano, MP3 or MIDI.

What sets us apart (say it the same way everywhere): **free, whole songs (no 30-second limit), no
sign-up, no watermark, runs on your device, and exports an MP4 piano tutorial video.** Competitors'
free plans stop at 30 seconds, and no other free web tool goes from audio straight to a falling-notes
video.

## Rules

- Every claim must be true. Numbers come from `src/lib/accuracyStats.ts`; update the landing pages
  when those change. The comparison table (`/compare`) is dated: recheck it every few months.
- "Synthesia" only as a description ("Synthesia-style"), with the not-affiliated line.
- Few, substantial pages. Google treats many near-identical pages made for search variants as spam.
- A new public page: add it to `LANDING_PAGES` (or `ROUTE_META`), to the isolation lists
  (`src/lib/isolation.ts`, `vite.config.ts`, `netlify.toml`), and to `public/llms.txt`.

## Off the site (the owner's to-do list)

1. **Google Search Console:** add piano2vision.com, submit `https://piano2vision.com/sitemap.xml`,
   and use URL Inspection on a few pages. Also **Bing Webmaster Tools** (ChatGPT search and Copilot
   use Bing).
2. **YouTube:** short how-to videos named like the searches ("How to make a Synthesia piano video
   from an MP3 (free)"), each linking to its landing page. YouTube is the most-cited site in AI
   Overviews.
3. **Get listed:** "best free audio to MIDI / sheet music" roundups make up most AI Overview
   citations in this category; ask their authors to include Piano2Vision. Answer Reddit and forum
   questions where it really helps.
4. **Launch posts:** Product Hunt, Hacker News (Show HN), r/piano and r/WeAreTheMusicMakers rules allowing.
5. Later: other languages (Spanish, Portuguese, German, Japanese, Korean).
