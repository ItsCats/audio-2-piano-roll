/**
 * What search engines and AI assistants read about each public page: titles, descriptions, the
 * Home page's questions and the pages written for one kind of search. Used by the app (Home, the
 * landing pages, RouteHead) and by the build (scripts/seo-prerender.ts), so both say the same thing.
 *
 * Keep every claim true and in step with the app: numbers come from src/lib/accuracyStats.ts (the
 * Accuracy page), features from what the app really does. Keyword research behind the page choice:
 * docs/SEO.md.
 *
 * Plain data only (no React, no browser APIs): vite.config.ts imports it.
 */
import { abs, appLd, breadcrumbLd, CANONICAL_ORIGIN, faqLd, howToLd, landingLd, organizationLd, websiteLd } from './jsonld';
import { LANGS, inLang, type Lang } from '../i18n/langs';
import type { Faq, LandingPage, RouteMeta } from './types';

export { CANONICAL_ORIGIN };

const FREE = 'Free, no sign-up, whole songs (no 30-second limit), no watermark, and it runs in your browser, so your music is not uploaded.';

// ------------------------------------------------------------------ Home

export const HOME = {
  title: 'Song to Piano Notes Converter: Free Online | Piano2Vision',
  description:
    'Convert any song to piano notes for free. Drop in an MP3 or video and get falling notes, sheet music, MIDI and a tutorial video. Whole songs, no sign-up.',
  h1: 'Turn any song into piano notes you can play',
  intro:
    'Piano2Vision is a free website that listens to a song (MP3, WAV, a video or a recording) and writes out the piano notes. It shows them falling onto a keyboard like a Synthesia tutorial, plays them with a real grand piano sound, and lets you edit them, practice them and export MIDI, sheet music (PDF or MusicXML) or an MP4 piano tutorial video. ' +
    FREE,
  /** the link to Home on the landing pages, in the words people search for */
  link: 'Turn any song into piano notes',
  stepsTitle: 'How to turn a song into piano notes',
  steps: [
    { name: 'Add your song', text: 'Drop in an MP3, WAV, M4A, FLAC or a video, or record what’s playing on your computer.' },
    { name: 'Say what it is', text: '“Full song” turns singing and a band into a piano version, with the tune in the right hand. “Piano solo” writes down a piano recording note for note.' },
    { name: 'Play it or save it', text: 'Watch the notes fall onto the keys, slow it down, and pick Easy, Medium or Hard. Save it as sheet music, MIDI or a video.' },
  ],
  /** the demo (Bach, public domain) in the Studio: public/home, 1120 × 580 */
  pictures: [
    { src: '/home/falling-notes.webp', alt: 'Piano notes falling onto a keyboard, the right hand in blue and the left hand in orange', caption: 'Falling notes you can play along with' },
    { src: '/home/sheet-music.webp', alt: 'Bach’s Prelude in C as piano sheet music', caption: 'The same song as sheet music' },
  ],
  guidesTitle: 'What you can do with it',
  featuresTitle: 'Features',
  features: [
    'Audio to piano roll: songs, piano recordings and videos become falling notes on a keyboard',
    'Full songs with singing and a band become a playable piano arrangement; piano recordings are transcribed note for note',
    'Easy, Medium and Hard versions of every song',
    'Piano tutorial video export: MP4 or WebM, up to 1440p at 60 fps, landscape, portrait (Shorts, TikTok, Reels) or square',
    'Export MIDI, WAV, a sheet music PDF and MusicXML',
    'Sheet music to piano roll: MusicXML, MuseScore, PDF or a photo of printed music',
    'Practice tools: slow down, loop, one hand at a time, metronome, and scoring with a MIDI keyboard',
    'Guitar: audio to guitar tab, with tuning, capo and bends',
    'Works on computers and phones, including iPhone Safari; open source (AGPL-3.0)',
  ],
  faqs: [
    {
      q: 'Is Piano2Vision free?',
      a: 'Yes. Piano2Vision is free, needs no account, works on whole songs (there is no 30-second limit) and puts no watermark on your videos. It is a personal, non-commercial project.',
    },
    {
      q: 'Can I turn a song into piano sheet music?',
      a: 'Yes. When the notes are ready, open the sheet music view, or use Export to save a PDF or a MusicXML file. Pick the Easy, Medium or Hard version first, and fix any wrong notes before you save it.',
    },
    {
      q: 'Can I convert audio or an MP3 to Synthesia?',
      a: 'Yes. Import the song and Piano2Vision plays it as Synthesia-style falling notes, no MIDI file needed. Export → MIDI gives a file Synthesia can open, and Export → Video saves an MP4 with falling notes on a piano keyboard, the piano sound or the original song, up to 1440p at 60 fps, in landscape for YouTube or portrait for Shorts, TikTok and Reels. Nothing to install and no watermark.',
    },
    {
      q: 'Can Piano2Vision convert MP3 to MIDI?',
      a: 'Yes. Import an MP3 (or WAV, M4A, FLAC or a video) and choose Export → MIDI. You can fix wrong notes in the piano roll first, and also export the result as sheet music.',
    },
    {
      q: 'How accurate is it?',
      a: 'On recorded concert piano with an exact answer key, the default Piano solo model gets 96% of the notes right (the High accuracy model 98%). Full songs with singing, drums and a band are harder: you get a playable piano arrangement of the tune and harmony, not a note-for-note copy. The Accuracy page shows every measurement.',
    },
    {
      q: 'Does it work on pop songs with singing and drums, or only solo piano?',
      a: 'Both. "Full song" separates the voice and drums in your browser and writes a piano arrangement with the tune in the right hand and bass and chords in the left. "Piano solo" writes every note of a piano recording.',
    },
    {
      q: 'Are my songs uploaded?',
      a: 'No. The notes are worked out by AI models that run inside your browser, and your songs are saved on your own device.',
    },
    {
      q: 'Does it work on iPhone and Android?',
      a: 'Yes, in Safari and Chrome on phones and tablets as well as on computers. Long songs are faster on a computer.',
    },
    {
      q: 'Can it read sheet music from a PDF or a photo?',
      a: 'Yes. Import a PDF or a photo of printed piano music and it is turned into a piano roll you can watch, hear and export as MIDI. The reader got about 99% of notes and rhythms right on clear printed test pages. MusicXML and MuseScore files import exactly.',
    },
    {
      q: 'Can I use a song from YouTube or Spotify?',
      a: 'Piano2Vision does not download from YouTube or other sites. You can record the sound playing in another tab on your computer, or screen-record on your phone and import that video. Only use music you are allowed to use.',
    },
    {
      q: 'Can it make guitar tabs too?',
      a: 'Yes. Choose Guitar on the Import page and a guitar recording becomes tab, with the fret and string for each note, tuning and capo options, and bends.',
    },
  ] as Faq[],
};

export const APP_FEATURES = HOME.features;

// ------------------------------------------------------------------ landing pages

export const LANDING_PAGES: LandingPage[] = [
  {
    path: '/audio-to-piano-roll',
    nav: 'Audio to piano roll',
    title: 'Audio to Piano Roll Converter: Free, Online | Piano2Vision',
    description: 'Convert any song or recording into a falling-notes piano roll you can play along with. Free, no sign-up, full songs, runs in your browser.',
    eyebrow: 'Audio to piano roll',
    h1: 'Free audio to piano roll converter',
    answer:
      'To turn audio into a piano roll, drop an MP3, WAV or video on this page. AI models in your browser find the notes and show them falling onto a keyboard, with a grand piano sound, Easy, Medium and Hard versions, and MIDI, sheet music and video export. ' +
      FREE,
    tool: 'roll',
    cta: { label: 'Convert a song', to: '/import' },
    stepsTitle: 'How to turn a song into a piano roll',
    steps: [
      { name: 'Say what it is', text: '"Song with singing or a band" puts the tune in the right hand; "Piano only" writes down every note of a piano recording.' },
      { name: 'Drop in the song', text: 'Pick an MP3, WAV, M4A, FLAC or a video above. On the Import page you can also record with the microphone or record the sound playing on your computer.' },
      { name: 'Open the piano roll', text: 'The notes fall onto the keyboard in time with the music. Slow it down, loop a part, practice one hand at a time or switch to sheet music.' },
      { name: 'Fix and export', text: 'Fix any wrong notes in Edit mode, then export MIDI, a sheet music PDF, MusicXML or a falling-notes video.' },
    ],
    sections: [
      {
        h2: 'What is a piano roll?',
        body: [
          'A piano roll shows music as bars on a timeline: each bar is a note, its height is the pitch and its length is how long the key is held. In a falling-notes view (the style made popular by Synthesia and YouTube piano tutorials) the bars fall onto a keyboard, so you can learn a song by watching which keys to press, without reading sheet music.',
        ],
      },
      {
        h2: 'How accurate is the conversion?',
        body: [
          'For piano recordings, the default Piano solo model got 96% of the notes right on recorded concert piano with an exact answer key (Fast 94%, High accuracy 98%). For songs with singing, drums and a band, Piano2Vision writes a playable piano arrangement: the singer’s tune in the right hand and the bass and chords in the left. That is harder, so expect to fix some notes. Every number and how it was measured is on the Accuracy page.',
        ],
      },
      {
        h2: 'Why Piano2Vision',
        body: [],
        bullets: [
          'Free with no account and no 30-second limit',
          'Runs on your device: your music is not uploaded',
          'Works on computers, iPhone and Android',
          'Easy, Medium and Hard versions of every song',
          'Exports MIDI, sheet music and an MP4 piano tutorial video',
        ],
      },
    ],
    faqs: [
      { q: 'Can I convert a song to a piano roll for free?', a: 'Yes. Piano2Vision is free with no sign-up, and converts whole songs, not just the first 30 seconds.' },
      { q: 'What audio files can I use?', a: 'MP3, WAV, M4A, AAC, FLAC, OGG, Opus and AIFF, and videos such as MP4, MOV and WebM (only their sound is used). You can also record with the microphone.' },
      { q: 'Does it work with songs that have singing and drums?', a: 'Yes. "Full song" mode separates the voice and drums in your browser and writes a piano arrangement: the tune in the right hand, bass and chords in the left.' },
      { q: 'Can I edit the notes?', a: 'Yes. In Edit mode you can add, delete, move and lengthen notes in the piano roll, or edit them on the sheet music.' },
      { q: 'Is it like Synthesia?', a: 'It uses the same falling-notes idea, but starts from audio: you don’t need a MIDI file. Piano2Vision is a separate free project, not affiliated with Synthesia.' },
    ],
    related: ['/piano-tutorial-video-maker', '/mp3-to-midi', '/audio-to-sheet-music'],
  },
  {
    path: '/piano-tutorial-video-maker',
    nav: 'Piano tutorial video maker',
    title: 'Piano Tutorial Video Maker: Song to Synthesia-Style MP4',
    description: 'Make a falling-notes piano tutorial video (Synthesia-style) from any song, MP3 or MIDI. Free MP4 export up to 1440p 60 fps, no watermark, no install.',
    eyebrow: 'Synthesia-style video maker',
    h1: 'Make a Synthesia-style piano tutorial video from any song',
    answer:
      'Piano2Vision turns a song, an MP3 or a MIDI file into a falling-notes piano video. Drop it on this page and download an MP4 of the notes falling onto a piano keyboard (WebM in some browsers). In the Studio you can change the look, go up to 1440p at 60 fps, and use the piano sound or the original song. ' +
      FREE,
    tool: 'video',
    cta: { label: 'Make a video', to: '/import' },
    stepsTitle: 'How to make a falling-notes piano video',
    steps: [
      { name: 'Drop in the music', text: 'Pick a song (MP3, WAV, a video) or a MIDI file above. Songs are turned into notes in your browser.' },
      { name: 'Download the video', text: 'It is made right here in 1080p with the piano sound. Pick the Full, Medium or Easy version.' },
      { name: 'Make it yours', text: 'Open it in the Studio to fix notes and choose note colors, the keyboard, effects and a background. Add a title page, an end card or your channel name.' },
      { name: 'Export any format', text: 'In the Studio, Export → Video: MP4 or WebM, up to 1440p at 60 fps, landscape for YouTube, portrait for Shorts, TikTok and Reels, or square.' },
    ],
    sections: [
      {
        h2: 'What you can put in the video',
        body: [],
        bullets: [
          'Falling notes on a realistic keyboard, with left and right hand in different colors',
          'The grand piano sound, the original song, or both',
          'A title page and an optional end card',
          'Your own watermark or channel name (off by default: no Piano2Vision watermark)',
          'A hand-cam: a video of your own hands at the bottom or in a corner, in sync with the notes',
        ],
      },
      {
        h2: 'Without Synthesia or a MIDI file',
        body: [
          'Classic falling-notes tools need a MIDI file to start from, and some need to be installed or bought to save a video. Piano2Vision starts from the audio itself, and the video export is free in the browser. Synthesia is a trademark of its owner; Piano2Vision is a separate free project and is not affiliated with it.',
        ],
      },
    ],
    faqs: [
      { q: 'How do people make Synthesia piano videos?', a: 'Most falling-notes piano videos are made by playing a song on a MIDI keyboard (or getting a MIDI file) and rendering it with a visualizer. Piano2Vision skips the MIDI step: it finds the notes in the song itself and exports the video in your browser.' },
      { q: 'How do I make a Synthesia video from an MP3?', a: 'Import the MP3 into Piano2Vision, let it find the notes, then choose Export → Video. You get an MP4 with falling notes and no MIDI file is needed.' },
      { q: 'Is there a free Synthesia video maker online?', a: 'Yes. Piano2Vision makes Synthesia-style falling-notes videos for free in the browser, with no install, no account and no watermark.' },
      { q: 'Is there a free alternative to SeeMusic or Synthesia for videos?', a: 'Yes. Piano2Vision exports falling-notes piano videos for free, with no install and no watermark. It is a separate project, not affiliated with SeeMusic or Synthesia.' },
      { q: 'Can I add a hand-cam?', a: 'Yes. Add a video of your own hands playing and Piano2Vision puts it at the bottom of the exported video or in a corner, in sync with the falling notes.' },
      { q: 'Can I make vertical videos for TikTok, Reels or YouTube Shorts?', a: 'Yes. Pick the portrait (9:16) layout when exporting. Landscape (16:9) and square are also available.' },
      { q: 'Can the video use the original song instead of a piano?', a: 'Yes. The video can use the piano sound, the original song, or a mix of both.' },
      { q: 'What resolution and frame rate can I export?', a: 'Up to 1440p at 60 fps, as MP4 or WebM. Long songs take longer to export on a phone than on a computer.' },
    ],
    related: ['/midi-to-video', '/audio-to-piano-roll', '/sheet-music-to-midi'],
  },
  {
    path: '/mp3-to-midi',
    nav: 'MP3 to MIDI',
    title: 'MP3 to MIDI Converter: Free Audio to MIDI Online',
    description: 'Convert MP3, WAV or a recording to MIDI for free. Piano transcription with 96% of notes right on concert piano. No sign-up, no upload, full songs.',
    eyebrow: 'Audio to MIDI',
    h1: 'Free MP3 to MIDI converter',
    answer:
      'To convert an MP3 to MIDI, drop it on this page, wait while your browser finds the notes, then press Download MIDI. It works with MP3, WAV, M4A, FLAC and videos, is made for piano (96% of notes right on recorded concert piano with the default model), and also turns full songs into a piano arrangement. ' +
      FREE,
    tool: 'midi',
    cta: { label: 'Convert to MIDI', to: '/import' },
    stepsTitle: 'How to convert audio to MIDI',
    steps: [
      { name: 'Say what it is', text: '"Piano only" writes every note of a piano recording; "Song with singing or a band" turns a full song into a piano arrangement.' },
      { name: 'Drop in the audio', text: 'Pick an MP3, WAV, M4A, FLAC, OGG or a video above. It is converted on your device, on this page.' },
      { name: 'Download the MIDI', text: 'You get a standard .mid file with the left and right hand on separate tracks, ready for any DAW, notation program or Synthesia. Pick the Full, Medium or Easy version.' },
      { name: 'Fix notes if you like', text: 'Open it in the Studio to listen back and correct wrong notes, then export the MIDI again.' },
    ],
    sections: [
      {
        h2: 'Measured accuracy',
        body: [
          'On recorded concert piano with an exact answer key, the Piano solo models got 94% (Fast), 96% (Normal, the default) and 98% (High accuracy) of the notes right, including note lengths and the sustain pedal. Full band songs are much harder for any audio-to-MIDI tool; there you get the tune, bass and chords as a playable piano part. The Accuracy page lists every test.',
        ],
      },
      {
        h2: 'What else you can export',
        body: [],
        bullets: ['Sheet music as PDF or MusicXML', 'A WAV with the grand piano sound', 'A falling-notes MP4 video', 'A project file to keep editing later'],
      },
    ],
    faqs: [
      { q: 'Can I convert MP3 to MIDI for free?', a: 'Yes. Piano2Vision converts MP3 to MIDI for free with no sign-up and no length limit.' },
      { q: 'Is my audio uploaded to a server?', a: 'No. The conversion runs on your own device, in the browser.' },
      { q: 'Does it work for instruments other than piano?', a: 'Songs with singing, drums, bass and guitars become a piano arrangement of them. For a guitar part, choose Guitar on the Import page to get guitar tab.' },
      { q: 'How long does it take?', a: 'On a computer, a piano recording takes about 6 seconds per minute of music with the default model; a full song with voice separation about a minute per minute of music. Phones are slower.' },
      { q: 'Can I open the MIDI in Synthesia, FL Studio or GarageBand?', a: 'Yes. It is a standard MIDI file that Synthesia, any DAW and notation programs such as MuseScore can open.' },
      { q: 'Can you convert a YouTube song to MIDI?', a: 'Piano2Vision does not download from YouTube. Record the sound playing in another tab on your computer (Import → Computer sound), or screen-record on your phone and import the video, then export MIDI. Only use music you are allowed to use.' },
      { q: 'What is the best free audio to MIDI converter?', a: 'It depends on the music. Spotify’s Basic Pitch is free and open source and works on many instruments. Piano2Vision is free for whole songs with no sign-up and is tuned for piano, with piano models that got 94–98% of notes right on concert piano, plus sheet music and video export. Several paid tools limit free use to the first 30 seconds.' },
    ],
    related: ['/audio-to-sheet-music', '/audio-to-piano-roll', '/midi-to-video'],
  },
  {
    path: '/audio-to-sheet-music',
    nav: 'Audio to sheet music',
    title: 'Audio to Sheet Music Free: MP3 to Piano Sheet Music',
    description: 'Turn an MP3 or recording into piano sheet music for free. AI transcription in your browser, edit the notes, export PDF or MusicXML. No sign-up.',
    eyebrow: 'Audio to sheet music',
    h1: 'Convert audio to piano sheet music, free',
    answer:
      'Piano2Vision transcribes a song or piano recording into notes and engraves them as piano sheet music. Drop the audio on this page and download the sheet music as a PDF, or as MusicXML for MuseScore, Finale or Sibelius. You can fix any notes on the page in the Studio. ' + FREE,
    tool: 'sheet',
    cta: { label: 'Transcribe a song', to: '/import' },
    stepsTitle: 'How to transcribe a song into sheet music',
    steps: [
      { name: 'Drop in the recording', text: 'Pick an MP3, WAV or a video above, and say whether it is only piano or a song with singing or a band.' },
      { name: 'Let it find the notes', text: 'It runs on your device. A piano recording is written note for note; a song with singing is arranged for piano.' },
      { name: 'Download the sheet music', text: 'Save a PDF to print, or MusicXML to keep editing in notation software.' },
      { name: 'Correct it', text: 'The Studio shows the notes as a grand staff with the key, measures, ties and triplets worked out. Click a note to change it.' },
    ],
    sections: [
      {
        h2: 'How good is the sheet music?',
        body: [
          'The notes come from the same models that got 94–98% of the notes right on recorded concert piano. Turning a performance into readable notation is a second step: Piano2Vision picks the key, beat and measures and cleans up rhythms, but expressive playing with rubato can still need some fixes. Easy and Medium versions give simpler sheet music for beginners.',
        ],
      },
    ],
    faqs: [
      { q: 'Can AI turn a song into sheet music?', a: 'Yes. Piano2Vision uses AI models in your browser to find the notes, then writes them as piano sheet music you can edit and print.' },
      { q: 'Is it free?', a: 'Yes, with no account and no 30-second limit, and the PDF and MusicXML exports are free too.' },
      { q: 'Can I get easier sheet music for beginners?', a: 'Yes. Every song has Easy, Medium and Hard versions, and the sheet music follows the one you pick.' },
      { q: 'Can I open the result in MuseScore?', a: 'Yes. Export MusicXML (or MIDI) and open it in MuseScore, Finale, Sibelius or Dorico.' },
      { q: 'Is there a free AnthemScore alternative?', a: 'Piano2Vision is a free, browser-based alternative for piano: it transcribes whole songs to notes and sheet music with no install, no account and no trial limit, and exports PDF, MusicXML and MIDI.' },
      { q: 'How do I transcribe a piano recording?', a: 'Import the recording and choose "Piano solo". Pick Normal (the default), Fast, or High accuracy for the most notes right, then check the result on the sheet music.' },
    ],
    related: ['/mp3-to-midi', '/sheet-music-to-midi', '/audio-to-piano-roll'],
  },
  {
    path: '/sheet-music-to-midi',
    nav: 'Sheet music to MIDI',
    title: 'Sheet Music to MIDI & Piano Roll: PDF or Photo, Free',
    description: 'Turn a PDF, a photo of printed music, MusicXML or MuseScore into falling piano notes, MIDI and video. Free sheet music scanner in your browser.',
    eyebrow: 'Sheet music scanner',
    h1: 'Turn sheet music into a piano roll and MIDI',
    answer:
      'Piano2Vision reads printed piano music from a PDF or a phone photo, or imports MusicXML and MuseScore files exactly, and turns it into falling notes you can watch, hear and play along with. Drop the music on this page to download the MIDI, or open it in the Studio to make a piano tutorial video. ' + FREE,
    tool: 'score-midi',
    cta: { label: 'Import sheet music', to: '/import?tab=midi' },
    stepsTitle: 'How to turn sheet music into a piano roll',
    steps: [
            { name: 'Add the music', text: 'Drop a PDF, one or more photos of printed pages, a MusicXML (.musicxml, .mxl) or a MuseScore (.mscz) file on this page.' },
      { name: 'Download the MIDI', text: 'The music is read on your device. You can also save MusicXML or a clean PDF.' },
      { name: 'Check it on the piano roll', text: 'Open it in the Studio to see the notes fall onto the keyboard. Compare with your page, fix any misread note, practice with it or make a video.' },
    ],
    sections: [
      {
        h2: 'How accurate is the scanner?',
        body: [
          'The reader got about 99% of notes and rhythms right on clear printed test pages and 97–98% on real printed scores. It takes about 30–75 seconds per page on a computer. Handwritten music and lyrics are not read (tempo marks are, also where the tempo changes), and a curved or blurry photo makes mistakes more likely, so lay the page flat.',
        ],
      },
    ],
    faqs: [
      { q: 'Can I convert a PDF of sheet music to MIDI?', a: 'Yes. Import the PDF into Piano2Vision, check the notes, then export MIDI.' },
      { q: 'Can I take a photo of sheet music?', a: 'Yes. Photos from your phone work; lay the page flat in even light and hold the phone straight above it.' },
      { q: 'Is the sheet music scanner free?', a: 'Yes, including multi-page PDFs, with no account.' },
      { q: 'Can I turn sheet music into Synthesia?', a: 'Yes. Once the sheet music is a piano roll it plays as falling notes; choose Export → MIDI for a file Synthesia opens, or Export → Video for a Synthesia-style MP4.' },
      { q: 'How do I hear what sheet music sounds like?', a: 'Import the PDF, photo or MusicXML file and press play: Piano2Vision plays it with a sampled grand piano while the notes fall onto the keyboard.' },
    ],
    related: ['/midi-to-video', '/piano-tutorial-video-maker', '/audio-to-sheet-music'],
  },
  {
    path: '/midi-to-video',
    nav: 'MIDI to video',
    title: 'MIDI to Video: Free Falling-Notes MIDI Visualizer (MP4)',
    description: 'Turn a MIDI file into a falling-notes piano video (MP4, up to 1440p 60 fps) with a real piano sound. Free MIDI visualizer in your browser, no install.',
    eyebrow: 'MIDI visualizer',
    h1: 'Turn a MIDI file into a falling-notes piano video',
    answer:
      'Drop a MIDI file on this page and download a video of it as falling notes on a piano keyboard, with a sampled grand piano. In the Studio you can change the look and export up to 1440p at 60 fps, in landscape, portrait or square. ' + FREE,
    tool: 'midi-video',
    cta: { label: 'Import a MIDI file', to: '/import?tab=midi' },
    stepsTitle: 'How to turn MIDI into a video',
    steps: [
      { name: 'Drop in the MIDI file', text: 'Pick a .mid or .midi file above. The video starts to be made right away.' },
      { name: 'Download the video', text: 'A 1080p MP4 (WebM in some browsers) with the piano sound.' },
      { name: 'Style it', text: 'Open it in the Studio for colors, the keyboard look, effects, a background and a title page. Tracks are split into left and right hand automatically; you can change which notes belong to which hand.' },
      { name: 'Export again', text: 'Export → Video in the Studio saves it with your look, for YouTube, Shorts or square.' },
    ],
    sections: [
      {
        h2: 'More than a visualizer',
        body: ['You can also practice the MIDI file with a MIDI keyboard and get scored, slow it down, loop parts, see it as sheet music, and export a sheet music PDF.'],
      },
    ],
    faqs: [
      { q: 'How do I convert MIDI to MP4?', a: 'Import the MIDI file into Piano2Vision and choose Export → Video. The MP4 has falling notes and a grand piano sound.' },
      { q: 'Do I need to install anything?', a: 'No. Everything, including the video export, runs in the browser on a computer or phone.' },
      { q: 'Is there a watermark?', a: 'No. You can add your own channel name or logo if you want.' },
      { q: 'I don’t have a MIDI file. Can I start from a song?', a: 'Yes. Import the song itself (MP3, WAV or a video) and Piano2Vision finds the notes for you.' },
    ],
    related: ['/piano-tutorial-video-maker', '/sheet-music-to-midi', '/mp3-to-midi'],
  },
  {
    path: '/audio-to-guitar-tab',
    nav: 'Audio to guitar tab',
    title: 'Audio to Guitar Tab Converter: Free MP3 to Tabs Online',
    description: 'Turn a guitar recording into tab with the string and fret of every note. Tuning and capo options, bends, MusicXML export. Free, in your browser.',
    eyebrow: 'Guitar tab from audio',
    h1: 'Turn a guitar recording into tabs',
    answer:
      'Drop a guitar recording on this page. AI models in your browser find each note and the string and fret it was most likely played on, and show it as tab you can play along with, edit and export. ' + FREE,
    tool: 'tab',
    cta: { label: 'Transcribe guitar', to: '/import' },
    stepsTitle: 'How to get tab from a recording',
    steps: [
      { name: 'Say what it is', text: 'Choose "Guitar only", or "Full song" for a guitar with a band.' },
      { name: 'Set the tuning', text: 'Standard, drop D and others. For a capo, use the full Import page.' },
      { name: 'Drop in the recording', text: 'Pick an MP3, WAV or video of the guitar above, then download the tab as MusicXML.' },
      { name: 'Play along', text: 'Open it in the Guitar Studio to follow the tab with an animated guitar neck, slow it down and fix notes.' },
    ],
    sections: [
      {
        h2: 'Best results',
        body: [
          'A guitar on its own (acoustic, clean or distorted electric) works best. In a full band mix other instruments get in the way. Bends are detected and shown, and you can choose between a Normal and a High accuracy model. Guitar Pro and MusicXML tab files can be imported too.',
        ],
      },
      {
        h2: 'Guitar videos that show a tab',
        body: [
          'Many guitar videos show the tab on the screen. Import such a video as guitar and the strings and frets are read from the picture, while the times and the tuning come from the sound. This is much more exact than listening alone. It works with most styles: a white page or a see-through tab, a moving line, or a tab that scrolls by. Hammer-ons, pull-offs, slides, bends and vibrato written in the tab are read too.',
        ],
      },
    ],
    faqs: [
      { q: 'Is there an app that turns music into guitar tabs?', a: 'Yes. Piano2Vision is a free website (no app to install) that turns a guitar recording into tabs on a computer or phone.' },
      { q: 'Can it read the tab shown in a guitar video?', a: 'Yes. Save the video on your device, import it as guitar, and the numbers of the tab are read from the picture. Other tunings and a capo are found by listening. Only use videos you are allowed to use.' },
      { q: 'Does it work with a full band recording?', a: 'It works best on a guitar on its own. In a full band mix the other instruments get in the way and more notes are missed or wrong.' },
      { q: 'Can AI make guitar tabs from a song?', a: 'Yes. Piano2Vision finds the notes of a guitar recording and places them on strings and frets as tab.' },
      { q: 'Is it free?', a: 'Yes, with no account, and the recording stays on your device.' },
      { q: 'Does it work with distorted electric guitar?', a: 'Yes. The guitar models were trained for acoustic, clean and distorted electric guitar.' },
      { q: 'Can I export the tab?', a: 'Yes, as MusicXML tab (with real strings and frets) that MuseScore and Guitar Pro can open, or as MIDI.' },
    ],
    related: ['/mp3-to-midi', '/audio-to-sheet-music', '/audio-to-piano-roll'],
  },
  {
    path: '/learn-piano-by-ear',
    nav: 'Learn piano by ear',
    title: 'Learn Any Song on Piano by Ear: Free Falling-Notes Practice',
    description: 'No sheet music? Load the song, see its notes fall onto a keyboard, slow it down and practice one hand at a time. Free, in your browser, no sign-up.',
    eyebrow: 'Learn songs without sheet music',
    h1: 'Learn any song on piano, even without sheet music',
    answer:
      'To learn a song on piano without sheet music, drop the song on this page. It works out the notes and shows them falling onto a keyboard, so you can see which keys to press, slow the song down, loop the hard part and practice one hand at a time, starting with an Easy version. ' +
      FREE,
    tool: 'roll',
    cta: { label: 'Start with a song', to: '/import' },
    stepsTitle: 'How to learn a song by ear with Piano2Vision',
    steps: [
      { name: 'Drop in the song', text: 'Pick an MP3, WAV or a video above. For a pop song choose "Song with singing or a band", for a piano recording "Piano only". Then open the piano roll.' },
      { name: 'Start with Easy', text: 'Easy keeps the tune and a simple left hand; move up to Medium and Hard when you are ready.' },
      { name: 'Practice slowly', text: 'Slow the song down, loop the bars you are learning and practice the right hand, then the left, then both together.' },
      { name: 'Play along', text: 'Connect a MIDI keyboard to see how many notes you hit and how on time you were, or turn on the metronome.' },
    ],
    sections: [
      {
        h2: 'Practice tools',
        body: [],
        bullets: [
          'Slow down without changing the pitch, and loop any part',
          'Right hand, left hand or both, each with its own color and volume',
          'Easy, Medium and Hard versions of the same song',
          'Note names on the keys and notes, and a sheet music view',
          'MIDI keyboard scoring and a metronome',
        ],
      },
      {
        h2: 'Falling notes or sheet music?',
        body: [
          'Falling notes show exactly which key to press and for how long, so you can start playing a song the same day, the way Synthesia-style YouTube tutorials work. The same song is also shown as sheet music whenever you want to learn to read it.',
        ],
      },
    ],
    faqs: [
      { q: 'How do I learn a song on piano without sheet music?', a: 'Import the song into Piano2Vision. It finds the notes and shows them falling onto a keyboard, so you can follow which keys to press, slow it down and practice one hand at a time.' },
      { q: 'How do I find the piano notes of any song?', a: 'Import the song (an MP3, a video or a recording) and Piano2Vision writes out the notes on a piano roll and as sheet music, with note names if you turn them on.' },
      { q: 'Is there a free Synthesia alternative?', a: 'Piano2Vision is a free falling-notes piano website. Unlike Synthesia it can start from a song recording instead of a MIDI file, and it runs in the browser. It is not affiliated with Synthesia.' },
      { q: 'Can I slow a song down to practice?', a: 'Yes. Slow it down without changing the pitch, loop the part you are learning, and speed it back up as you improve.' },
      { q: 'Can I connect my digital piano?', a: 'Yes. Connect a MIDI keyboard by USB (in Chrome or Edge on a computer) and Piano2Vision shows which notes you hit and how on time you were.' },
    ],
    related: ['/audio-to-piano-roll', '/piano-tutorial-video-maker', '/audio-to-sheet-music'],
  },
  {
    path: '/compare',
    nav: 'Compare tools',
    title: 'Free Audio to MIDI & Piano Tutorial Tools Compared (2026)',
    description: 'Piano2Vision, Songscription, Piano2Notes, AnthemScore, Basic Pitch and Synthesia compared: free limits, video export and where each one runs.',
    eyebrow: 'Comparison',
    h1: 'Audio to MIDI and piano tutorial tools compared',
    answer:
      'For turning songs into piano notes, the main differences between tools are how much is free, whether you get a falling-notes video, and whether your music is uploaded. Piano2Vision (our project) is free for whole songs with no account, makes MP4 piano tutorial videos and runs in your browser. Several paid transcription tools limit free use to the first 30 seconds, and Synthesia plays MIDI files rather than turning songs into notes.',
    tool: 'midi',
    cta: { label: 'Try Piano2Vision', to: '/import' },
    stepsTitle: 'How to choose',
    steps: [
      { name: 'For a piano tutorial video from a song', text: 'You need a tool that both finds the notes and exports video: Piano2Vision does both in the browser.' },
      { name: 'For MIDI of many instruments', text: 'Spotify’s Basic Pitch is free and open source and handles many instruments; Piano2Vision is tuned for piano.' },
      { name: 'For printed sheet music to play back', text: 'Use a sheet music scanner: Piano2Vision reads PDFs and photos for free.' },
      { name: 'For practicing a MIDI file as a game', text: 'Synthesia is a well-known falling-notes learning game for MIDI files.' },
    ],
    sections: [
      {
        h2: 'Side by side',
        body: [],
        table: {
          caption: 'What each tool offers, from its own website (checked December 2026)',
          rows: [
            ['Tool', 'Starts from a song recording', 'Free use', 'Falling-notes video', 'Where it runs'],
            ['Piano2Vision', 'Yes', 'Whole songs, no account', 'MP4 or WebM, free', 'In your browser, on your device'],
            ['Songscription', 'Yes', 'Free plan: 30-second clips', 'Interactive piano roll', 'Their servers (upload)'],
            ['Piano2Notes (Klangio)', 'Yes', 'First 30 seconds', 'No', 'Their servers (upload)'],
            ['AnthemScore', 'Yes', '30-second trial, then paid', 'No', 'Desktop app or web'],
            ['Basic Pitch (Spotify)', 'Yes (MIDI only)', 'Free, open source', 'No', 'Browser or Python'],
            ['Synthesia', 'No (needs a MIDI file)', 'Some songs free, full version paid', 'Falling notes on screen', 'Installed app'],
          ],
        },
        note: 'Prices and limits change: check each website. Synthesia, Songscription, Klangio, Piano2Notes, AnthemScore and Basic Pitch are trademarks of their owners; Piano2Vision is not affiliated with any of them.',
      },
      {
        h2: 'Accuracy',
        body: [
          'We publish how we measure ours: on recorded concert piano with an exact answer key, Piano2Vision’s piano models got 94–98% of the notes right. Full band songs are harder for every tool. Each tool tests on different music, so numbers from different websites are not directly comparable.',
        ],
      },
    ],
    faqs: [
      { q: 'What is the best free audio to MIDI converter?', a: 'For piano and for making tutorials, Piano2Vision is free for whole songs with no account and adds sheet music and video export. For other instruments, Spotify’s Basic Pitch is free and open source.' },
      { q: 'Is there a free alternative to Piano2Notes or Songscription?', a: 'Yes. Piano2Vision turns whole songs into piano notes for free with no account, while their free plans stop at 30 seconds.' },
      { q: 'Can Synthesia turn an MP3 into notes?', a: 'No. Synthesia plays MIDI files. To start from an MP3, convert it with a tool like Piano2Vision first, or make the falling-notes video in Piano2Vision directly.' },
    ],
    related: ['/mp3-to-midi', '/piano-tutorial-video-maker', '/audio-to-sheet-music'],
  },
];

// ------------------------------------------------------------------ other routes

export const ROUTE_META: Record<string, RouteMeta & { h1?: string }> = {
  '/import': {
    title: 'Import Music: Song, MIDI or Sheet Music | Piano2Vision',
    h1: 'Import music',
    description: 'Add a song (MP3, WAV, video), a MIDI file, sheet music (PDF, photo, MusicXML) or a recording, and Piano2Vision turns it into falling piano notes.',
  },
  '/accuracy': {
    title: 'How Accurate Is Piano2Vision? Measured Transcription Scores',
    h1: 'How accurate is it?',
    description: 'Measured accuracy of Piano2Vision’s audio-to-notes models: 94–98% of notes right on recorded concert piano, plus full songs, sheet music reading and speed.',
  },
  '/credits': { title: 'Credits and Licenses | Piano2Vision', h1: 'Credits and licenses', description: 'The AI models, piano samples and open-source libraries Piano2Vision is built on, with their licenses.' },
  '/privacy': { title: 'Privacy | Piano2Vision', h1: 'Privacy', description: 'What Piano2Vision stores and sends: your songs stay on your device unless you share a link; anonymous counts only.' },
  '/terms': { title: 'Terms | Piano2Vision', h1: 'Terms', description: 'The terms for using Piano2Vision, a free, non-commercial website.' },
  '/copyright': { title: 'Copyright | Piano2Vision', h1: 'Copyright', description: 'How to send a copyright notice to have a share link removed, counter-notices, and the licenses of Piano2Vision’s code and models.' },
  '/studio': { title: 'Piano Studio | Piano2Vision', description: HOME.description, noindex: true },
  '/library': { title: 'My Library | Piano2Vision', description: HOME.description, noindex: true },
  '/settings': { title: 'Settings | Piano2Vision', description: HOME.description, noindex: true },
  // the owner's share-link admin (src/pages/Admin.tsx): not linked, not in the sitemap
  '/admin': { title: 'Share link admin | Piano2Vision', description: 'Share link admin.', noindex: true },
};

/** pages in the sitemap and built as their own HTML file */
export const PUBLIC_ROUTES: string[] = ['/', ...LANDING_PAGES.map((p) => p.path), '/import', '/accuracy', '/credits', '/privacy', '/terms', '/copyright'];

export interface Head {
  title: string;
  description: string;
  canonical: string;
  image: string;
  noindex?: boolean;
  h1?: string;
  jsonLd: object[];
}

const norm = (p: string): string => (p.replace(/\/+$/, '') || '/').toLowerCase();

export function headFor(pathname: string): Head {
  const path = norm(pathname);
  const image = abs('/og-image.png');
  // a share link (src/pages/Share.tsx; ids are case-sensitive). The server puts the song's title in the
  // first load's head (netlify/share/core.ts); kept out of search results.
  const share = /^\/s\/([0-9A-Za-z]{8})\/?$/.exec(pathname);
  if (share)
    return {
      title: 'Shared sheet music | Piano2Vision',
      description: 'Piano sheet music shared with Piano2Vision: play it, watch the falling notes, and download the PDF, MIDI or MusicXML.',
      canonical: abs(`/s/${share[1]}`),
      image,
      noindex: true,
      jsonLd: [],
    };
  if (path === '/' || path === '/index.html')
    return {
      title: HOME.title,
      description: HOME.description,
      canonical: abs('/'),
      image,
      h1: HOME.h1,
      jsonLd: [websiteLd(), organizationLd(), appLd(HOME.description, APP_FEATURES), howToLd(HOME.stepsTitle, HOME.steps, '/'), faqLd(HOME.faqs)],
    };
  const landing = LANDING_PAGES.find((p) => p.path === path);
  if (landing) return { title: landing.title, description: landing.description, canonical: abs(landing.path), image, h1: landing.h1, jsonLd: landingLd(landing) };
  const key = path.startsWith('/studio') ? '/studio' : path;
  const m = ROUTE_META[key];
  if (m)
    return {
      title: m.title,
      description: m.description,
      canonical: abs(key),
      image,
      noindex: m.noindex,
      h1: m.h1,
      jsonLd: m.noindex ? [] : [breadcrumbLd([{ name: 'Piano2Vision', path: '/' }, { name: m.h1 ?? m.title, path: key }])],
    };
  return { title: 'Page not found | Piano2Vision', description: HOME.description, canonical: abs('/'), image, noindex: true, jsonLd: [] };
}

/** A page's head in one language: its own address, and links to the same page in the others (hreflang). */
export function headIn(h: Head, pathname: string, l: Lang): Head & { alternates: { lang: string; href: string }[] } {
  const path = h.noindex ? null : new URL(h.canonical).pathname;
  void pathname;
  if (path === null) return { ...h, alternates: [] };
  // the site's own addresses inside the structured data too (not files, and not the ids that name the site itself)
  const own = (x: unknown): unknown => {
    if (typeof x === 'string') return x.startsWith(`${CANONICAL_ORIGIN}/`) && !/\.\w+$|#(website|org|app)$/.test(x) ? `${CANONICAL_ORIGIN}${inLang(x.slice(CANONICAL_ORIGIN.length), l)}` : x === 'en-US' ? LANGS.find((g) => g.code === l)!.locale : x;
    if (Array.isArray(x)) return x.map(own);
    return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, own(v)])) : x;
  };
  return {
    ...h,
    canonical: abs(inLang(path, l)),
    jsonLd: own(h.jsonLd) as Head['jsonLd'],
    alternates: [...LANGS.map((g) => ({ lang: g.code as string, href: abs(inLang(path, g.code)) })), { lang: 'x-default', href: abs(path) }],
  };
}
