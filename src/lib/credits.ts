/**
 * Everything Piano2Vision uses that was made by someone else, with its licence.
 * Shown on the Credits page (/credits). Keep this list in sync when adding a model, sound,
 * font or library (and check the licence allows redistribution from a public website).
 */
/**
 * Where the source code of Piano2Vision is published (GNU AGPL, version 3 or later; the homr sheet-music reader
 * in src/lib/omr/homr is version 3 only; see LICENSE). Linked from the sidebar, Settings, the Accuracy page and the
 * Credits page to offer the source to every user (AGPL section 13). If you run a modified version, point this at
 * your own source.
 */
export const SOURCE_REPO_URL = 'https://github.com/ItsCats/audio-2-piano-roll';
/**
 * The commit this build was made from: VITE_COMMIT, or Netlify's COMMIT_REF (vite.config.ts passes it in), so the
 * source link shows exactly the code being served. Empty in local builds: the link then opens the repository.
 */
export const SOURCE_COMMIT: string = ((c: unknown) => (typeof c === 'string' && /^[0-9a-f]{7,40}$/i.test(c.trim()) ? c.trim() : ''))(import.meta.env?.VITE_COMMIT);
export const SOURCE_CODE_URL = SOURCE_COMMIT ? `${SOURCE_REPO_URL}/tree/${SOURCE_COMMIT}` : SOURCE_REPO_URL;
/** The models we trained ourselves: a page for each, the files and a page to try it. */
export const MODELS_REPO_URL = 'https://github.com/ItsCats/piano2vision-models';
export const SOURCE_CODE_LABEL = 'Source code (AGPL-3.0)';
/** Shown next to the license and warranty notices (Terms, Credits). */
export const COPYRIGHT_LINE = 'Copyright (C) 2026 Jack Anderson. The homr sheet-music reader: Copyright the homr contributors, port Copyright the Piano2Vision contributors.';
/** The license in words (README, Terms, Credits footer, THIRD_PARTY_NOTICES.md say the same). */
export const LICENSE_WORDS = 'version 3 or later; the homr sheet-music reader is version 3 only';

export interface Credit {
  name: string;
  /** What Piano2Vision uses it for. */
  use: string;
  author: string;
  license: string;
  licenseUrl?: string;
  url: string;
  /** Changes we made, or other notes required by the licence. */
  note?: string;
}

export interface CreditGroup {
  id: string;
  title: string;
  intro?: string;
  items: Credit[];
}

const LIC = {
  apache: 'https://www.apache.org/licenses/LICENSE-2.0',
  mit: 'https://opensource.org/license/mit',
  isc: 'https://opensource.org/license/isc-license-txt',
  mpl: 'https://www.mozilla.org/en-US/MPL/2.0/',
  lgpl: 'https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html',
  ofl: 'https://openfontlicense.org/',
  ccby3: 'https://creativecommons.org/licenses/by/3.0/',
  ccby4: 'https://creativecommons.org/licenses/by/4.0/',
  ccbyncsa4: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  cc0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  bsd3: 'https://opensource.org/license/bsd-3-clause',
  unlicense: 'https://unlicense.org/',
  agpl3: 'https://www.gnu.org/licenses/agpl-3.0.html',
  gpl3: 'https://www.gnu.org/licenses/gpl-3.0.html',
  gpl2: 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
  ccbync4: 'https://creativecommons.org/licenses/by-nc/4.0/',
};

export const CREDITS: CreditGroup[] = [
  {
    id: 'models',
    title: 'AI models',
    intro: 'These run on your own device, inside your browser. Your audio is never uploaded to use them.',
    items: [
      {
        name: 'Basic Pitch',
        use: 'Listens to the audio and detects the notes (the default transcription model).',
        author: 'Spotify (Rachel Bittner, Juan José Bosch, David Rubinstein, Gabriel Meseguer-Brocal, Sebastian Ewert)',
        license: 'Apache-2.0',
        licenseUrl: LIC.apache,
        url: 'https://github.com/spotify/basic-pitch',
        note: 'We run the published TF.js model with our own inference and note-extraction code.',
      },
      {
        name: 'High-resolution Piano Transcription',
        use: 'The “High accuracy” piano model: trained only on piano recordings, it finds the notes, their exact start and end times and how hard each key was struck. Used on its own for solo piano, or added to Full song for instrumental songs (it listens to the separated instruments and some of its notes are blended in). It is also the teacher our Fast and Normal piano models learned from. Downloaded only when you choose it.',
        author: 'Qiuqiang Kong, Bochen Li, Xuchen Song, Yuan Wan, Yuxuan Wang (ByteDance; “High-resolution Piano Transcription with Pedals by Regressing Onset and Offset Times”, IEEE/ACM TASLP 2021)',
        license: 'CC BY 4.0 (weights); MIT & Apache-2.0 (code)',
        licenseUrl: LIC.ccby4,
        url: 'https://zenodo.org/records/4034264',
        note: 'Changed: we converted the note model of the checkpoint “CRNN_note_F1=0.9677_pedal_F1=0.9186.pth” (Zenodo record 4034264, DOI 10.5281/zenodo.4034264) to ONNX with float16 weights (the pedal model is left out, the STFT basis is computed inside the model, and the file is split into 5 pieces for hosting) and rewrote its note post-processing in TypeScript. Model code: github.com/qiuqiangkong/piano_transcription_inference (MIT) and github.com/bytedance/piano_transcription (Apache-2.0); the audio front end inside the model comes from torchlibrosa (MIT, Qiuqiang Kong). The model was trained on the MAESTRO dataset.',
      },
      {
        name: 'Fast and Normal piano models (our own)',
        use: 'The “Fast” and “Normal” piano models for Piano solo: small models that learned to copy the High accuracy piano model above, so they run in a few seconds per minute of song, also on phones. Downloaded only when you use them.',
        author: 'The Piano2Vision contributors. Trained on the MAESTRO dataset v3 (Curtis Hawthorne et al., Google Magenta; CC BY-NC-SA 4.0), with the answers of the High-resolution Piano Transcription model (Qiuqiang Kong et al., ByteDance; CC BY 4.0) as the teacher',
        license: 'CC BY-NC-SA 4.0 (model weights, non-commercial)',
        licenseUrl: LIC.ccbyncsa4,
        url: 'https://magenta.tensorflow.org/datasets/maestro',
        note: 'We designed two small networks after the teacher’s layout (log-mel input, convolution blocks, a two-way GRU, separate note start, end, key-down and loudness outputs) and trained them from scratch on MAESTRO’s training recordings: half on the teacher’s answers, half on MAESTRO’s exact notes, with room echo, phone-microphone sound and background noise added to what they hear. No weights of the teacher are included. Because MAESTRO is CC BY-NC-SA 4.0, the weights are too (non-commercial, share alike): they are licensed separately from this app’s AGPL code (public/models/piano-student/LICENSE). They use the teacher’s note post-processing (above).',
      },
      {
        name: 'Barline model (our own)',
        use: 'Finds the beats, bar lines, time signature, pickup and tempo changes of a MIDI file that was played in on a keyboard, for its sheet music. Downloaded only when such a file is imported.',
        author: 'The Piano2Vision contributors. Trained on scores from PDMX (Phillip Long, Zachary Novack, Taylor Berg-Kirkpatrick, Julian McAuley, “PDMX: A Large-Scale Public Domain MusicXML Dataset for Symbolic Music Processing”, 2024; CC BY 4.0), public-domain and CC0 scores only',
        license: 'AGPL-3.0-only (model weights, like the app)',
        licenseUrl: LIC.agpl3,
        url: 'https://zenodo.org/records/15571083',
        note: 'We designed a small network (dilated convolutions over 50 frames per second of played notes and pedal) and trained it from scratch: the scores were played back with human-like timing (tempo drift and jumps, slowdowns, uneven chords, pedal, wrong notes), and the scores’ own bar lines were the answers. No score is included in the model (public/models/barnet/LICENSE).',
      },
      {
        name: 'Beat This! (small)',
        use: 'Hears the beats and bar lines in a piano recording, so the sheet music follows a pianist who slows down and speeds up. Downloaded only when you import a recording with a piano model.',
        author: 'Francesco Foscarin, Jan Schlüter, Gerhard Widmer (Institute of Computational Perception, JKU Linz)',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://github.com/CPJKU/beat_this',
        note: 'Changed: we converted the “small0” checkpoint to ONNX with int8 weights (public/models/beatthis/README.md). What turns its answers into bars is our own code. Paper: “Beat this! Accurate beat tracking without DBN postprocessing”, ISMIR 2024.',
      },
      {
        name: 'Tune finder (our own)',
        use: 'Finds which notes of a piano part are the tune, for the Easy and Medium versions. It is tiny (8 KB) and part of the app.',
        author: 'The Piano2Vision contributors. Trained on POP909 (Ziyu Wang, Ke Chen et al., “POP909: A Pop-song Dataset for Music Arrangement Generation”, ISMIR 2020; MIT, Copyright (c) 2020 Music X Lab).',
        license: 'AGPL-3.0-only (model weights, like the app)',
        licenseUrl: LIC.agpl3,
        url: 'https://github.com/music-x-lab/POP909-Dataset',
        note: 'We designed two very small networks and trained them from scratch on 536 of its songs, changed in many ways (other keys, the tune higher or lower, missed and extra notes), without the songs our tests use.',
      },
      {
        name: 'Band cover model (our own)',
        use: 'The band model for Full song: listens to the whole song, drums and singer included, and writes a piano cover you can play (the tune on top in the right hand, the bass and chords in the left), and marks the beats and bar lines. The singer’s tune is still found separately and put on top. Downloaded only when you use it.',
        author: 'The Piano2Vision contributors. Trained on Slakh2100 (Ethan Manilow, Gordon Wichern, Prem Seetharaman, Jonathan Le Roux, “Cutting Music Source Separation Some Slakh”, IEEE WASPAA 2019; CC BY 4.0), POP909 (Ziyu Wang, Ke Chen et al., “POP909: A Pop-song Dataset for Music Arrangement Generation”, ISMIR 2020; MIT, Copyright (c) 2020 Music X Lab), the Lakh MIDI Dataset (Colin Raffel, 2016; CC BY 4.0), VocalSet (Julia Wilkins, Prem Seetharaman, Alison Wahl, Bryan Pardo, “VocalSet: A Singing Voice Dataset”, ISMIR 2018; CC BY 4.0) and LibriSpeech (Vassil Panayotov, Guoguo Chen, Daniel Povey, Sanjeev Khudanpur, “LibriSpeech: an ASR corpus based on public domain audio books”, ICASSP 2015; CC BY 4.0)',
        license: 'CC BY 4.0 (model weights, separate from the app’s AGPL code)',
        licenseUrl: LIC.ccby4,
        url: 'https://zenodo.org/records/4599666',
        note: 'We trained it from scratch, with no weights of any other model and no non-commercial data: Slakh2100-redux songs (without the 20 the band tests use) with piano covers made by our own Cover v2 arranger from their MIDI notes as the answers, and POP909 songs played by a band of SoundFont instruments (MuseScore_General, MIT; GeneralUser GS by S. Christian Collins) with POP909’s own piano arrangements as the answers; the beats and bar lines come from the songs’ MIDI and beat files. Some songs got a synthesized singer-like voice on top. Version 2 (December 12) is the same model trained further, with fuller covers as the answers (the tune always on top) and more songs: Lakh MIDI songs played by the same SoundFont band, and real singers from VocalSet over band songs. Version 3 (December 30) is halfway between version 2 and the same model trained further with the voices of 251 people reading aloud (LibriSpeech), re-pitched to sing the tunes, so it follows a singer better. No audio or notes from these datasets are included (public/models/c1/LICENSE).',
      },
      {
        name: 'Band model (our own)',
        use: 'The earlier band model for Full song, used when the band cover model above cannot run: our Normal piano model, trained further on band songs so it turns guitars, bass, keys and strings into piano notes, which our Cover v2 arranger turns into a cover. Downloaded only when it is needed.',
        author: 'The Piano2Vision contributors. Trained on Slakh2100 (Ethan Manilow, Gordon Wichern, Prem Seetharaman, Jonathan Le Roux, “Cutting Music Source Separation Some Slakh”, IEEE WASPAA 2019; CC BY 4.0) and the MAESTRO dataset v3 (CC BY-NC-SA 4.0)',
        license: 'CC BY-NC-SA 4.0 (model weights, non-commercial)',
        licenseUrl: LIC.ccbyncsa4,
        url: 'https://zenodo.org/records/4599666',
        note: 'Changed: we turned Slakh’s MIDI notes into piano answer keys (every pitched instrument, no drums, each at the octave it really sounds in) and trained the Normal piano model further on 1,269 of its training songs, with some MAESTRO solo piano mixed in. No Slakh audio or notes are included. Licensed separately from this app’s AGPL code (public/models/piano-student/LICENSE).',
      },
      {
        name: 'Guitab (our guitar models are based on it)',
        use: 'The Guitar option on the Import page: listens to a guitar recording (or the guitar part of a song, after the singing, drums and bass are removed) and finds each note’s string and fret. Downloaded only when you import a song as guitar.',
        author: 'Daniele Morotti (Guitab: model design, code and the original weights); fine-tuned by the Piano2Vision contributors',
        license: 'CC BY-NC-SA 4.0 (model weights, non-commercial); MIT (Guitab code)',
        licenseUrl: LIC.ccbyncsa4,
        url: 'https://github.com/DanieleMorotti/guitab',
        note: 'Changed: starting from Guitab’s published weights (huggingface.co/danmor/guitab, CC BY-NC-SA 4.0), we trained three models (Normal, High accuracy, and one for the guitar of full songs) further for electric, distorted and phone-recorded guitar, exported them to ONNX with 8-bit weights and split the files for hosting. Because the original weights are CC BY-NC-SA 4.0, ours are too (non-commercial, share alike): they are licensed separately from this app’s AGPL code (public/models/guitar/LICENSE). The spectrogram and note-reading code that runs them is ported from Guitab’s browser version (MIT).',
      },
      {
        name: 'Training data of the guitar models',
        use: 'Recordings and tabs our guitar models learned from (not included in the app).',
        author: 'GuitarSet (Xi, Bittner, Pauwels, Ye, Bello; CC BY 4.0); SynthTab (Zang et al.; CC BY-NC 4.0); Guitar-TECHS (Pedroza Villalobos, Taheri, Abreu, Corey, Roman; CC BY 4.0; players 1 and 2); EGFxSet (Pedroza, Meza, Roman; CC BY 4.0) and EG-IPT (Fiorini, Brochec, Borg, Pasini; CC BY 4.0), whose single notes were cut, re-pitched and mixed into generated practice clips',
        license: 'CC BY 4.0; SynthTab: CC BY-NC 4.0 (non-commercial)',
        licenseUrl: LIC.ccby4,
        url: 'https://zenodo.org/records/3371780',
        note: 'Amp captures from the Neural Amp Modeler community (GPL v3) and guitarix cabinet impulse responses (GPL-2.0-or-later) were used only to make training audio sound like real amps; nothing from them is in the models. The High accuracy model also practiced on full-song-like clips: training recordings mixed with a band made by our own code, then passed through SCNet (below), as the app does for “Full song”. The full-song model is half that model and half one that practiced much more with bands: accompaniments of songs from the Lakh MIDI Dataset (CC BY 4.0) played by the MuseScore_General SoundFont (MIT).',
      },
      {
        name: 'SCNet',
        use: 'Separates a song into vocals, drums and the rest, so the melody can follow the singer and drums don’t turn into false notes.',
        author: 'Weinan Tong et al. (“SCNet: Sparse Compression Network for Music Source Separation”, ICASSP 2024); ONNX conversion by audiojs; checkpoint via ZFTurbo’s Music-Source-Separation-Training',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://github.com/starrytong/SCNet',
        note: 'int8 ONNX file from huggingface.co/audiojs/scnet, served unmodified from this site with the author’s permission to redistribute converted copies. What it learned from: this checkpoint was trained on MUSDB18-HQ (Rafii et al., 2019), a set of songs whose terms say “for educational purposes only” and not for commercial use. We use the MIT model file, not the songs; the songs’ terms bound whoever trained it. Piano2Vision is free to use.',
      },
      {
        name: 'Spleeter (2 stems)',
        use: 'The “Fast” splitter for Full song: separates the singing from the instruments in a few seconds, so the tune can follow the singer on phones too.',
        author: 'Romain Hennequin, Anis Khlif, Felix Voituret, Manuel Moussallam, Deezer Research (“Spleeter: a fast and efficient music source separation tool with pre-trained models”, JOSS 2020); ONNX conversion and int8 quantization by the sherpa-onnx project (k2-fsa)',
        license: 'MIT (Spleeter code and pretrained models); Apache-2.0 (the ONNX conversion)',
        licenseUrl: LIC.mit,
        url: 'https://github.com/deezer/spleeter',
        note: 'The int8 ONNX files of the sherpa-onnx release “source-separation-models”, unchanged, split into pieces under 10 MB. Trained by Deezer on its own music catalog, not on MUSDB18. See public/models/spleeter/README.md.',
      },
      {
        name: 'CREPE (tiny)',
        use: 'A small pitch tracker for the singer’s voice. Shipped with the site for vocal-melody work; the current import does not run it yet.',
        author: 'Jong Wook Kim, Justin Salamon, Peter Li, Juan Pablo Bello (CREPE); PyTorch weights from torchcrepe by Max Morrison',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://github.com/marl/crepe',
        note: 'Converted to ONNX by us from torchcrepe’s “tiny” weights (see public/models/crepe/README.md).',
      },
      {
        name: 'homr',
        use: 'The sheet-music reader: reads printed sheet music from PDFs and photos. It finds the staffs, notes, bar lines and clefs, then transcribes each staff. Downloaded only when you first read a PDF or photo with it.',
        author: 'Christian Liebhardt and the homr contributors',
        license: 'AGPL-3.0-only (code and model weights)',
        licenseUrl: LIC.agpl3,
        url: 'https://github.com/liebharc/homr',
        note: 'homr 0.7.1, licensed under version 3 of the AGPL only. Changed by the Piano2Vision contributors in 2026: we ported its image analysis and MusicXML writer from Python to TypeScript (src/lib/omr/homr, AGPL-3.0-only, published with this app’s source) and run its three networks with ONNX Runtime Web; the segmentation weights are stored as 16-bit floats and the encoder with 8-bit weights to halve the download; title recognition (OCR) is left out. The original model files: github.com/liebharc/homr/releases/tag/onnx_checkpoints. Includes homr’s page joining, which is based on relieur by Papoteur and contributors (Apache-2.0). See src/lib/omr/homr/README.md and public/models/homr/README.md.',
      },
      {
        name: 'Tesseract OCR (tesseract.js)',
        use: 'Reads the tempo marks (like “♩ = 105”) on a photo, screenshot or scanned PDF page, so the song plays at them. Downloaded only when such a page is chosen (about 7 MB) and run in your browser.',
        author: 'Google and the Tesseract contributors (Tesseract, its English model); Jerome Wu, Balearica and the tesseract.js contributors (tesseract.js, tesseract.js-core)',
        license: 'Apache-2.0',
        licenseUrl: LIC.apache,
        url: 'https://github.com/naptha/tesseract.js',
        note: 'tesseract.js 7, its WebAssembly core (LSTM builds) and the English “best_int” model from tessdata (via @tesseract.js-data/eng), served unchanged from this site under /ocr/ (scripts/ocr-assets.ts). Only the top of the first page is read.',
      },
      {
        name: 'OpenCV (ported functions)',
        use: 'The image operations the sheet-music reader needs (contours, convex hulls, rotated boxes, ellipse fitting, the Subdiv2D triangulation, polygon filling, CLAHE, resizing, morphology, blurring, warping), rewritten in TypeScript with OpenCV’s algorithms so the results match homr’s.',
        author: 'Intel Corporation, Willow Garage, NVIDIA, Itseez, Advanced Micro Devices and the OpenCV contributors',
        license: '3-clause BSD and Apache-2.0',
        licenseUrl: LIC.bsd3,
        url: 'https://github.com/opencv/opencv',
        note: 'Ported from OpenCV 4.x imgproc (no OpenCV code is downloaded). Copyright notices and license: src/lib/omr/homr/LICENSE-OpenCV.txt.',
      },
      {
        name: 'Pillow (ported bicubic resize)',
        use: 'Scaling each page to the size the sheet-music reader expects, with the same filter as homr.',
        author: 'Secret Labs AB, Fredrik Lundh, Jeffrey A. Clark and contributors',
        license: 'MIT-CMU',
        licenseUrl: 'https://github.com/python-pillow/Pillow/blob/main/LICENSE',
        url: 'https://python-pillow.org',
        note: 'Pillow’s bicubic resampling rewritten in TypeScript. Copyright notices and license: src/lib/omr/homr/LICENSE-Pillow.txt.',
      },
      {
        name: 'Training data of the homr models',
        use: 'The data homr’s authors trained its networks on (not included in the app).',
        author: 'DeepScoresV2 (Tuggener et al.; CC BY 4.0) for the segmentation; OpenScore Lieder and String Quartets (CC0), GrandStaff (Ríos-Vila et al.), Camera-PrIMuS (Calvo-Zaragoza, Rizo), PDMX (public-domain subset) and the MuseTrainer library for the transcription',
        license: 'Mixed; Camera-PrIMuS: CC BY-NC 4.0 (non-commercial)',
        licenseUrl: LIC.ccbync4,
        url: 'https://github.com/liebharc/homr/blob/main/LICENSE_FAQ.md',
        note: 'The transcription model was partly trained on Camera-PrIMuS, whose published copy is licensed for non-commercial use only. Piano2Vision is free and non-commercial; anyone reusing these weights should check homr’s license FAQ.',
      },
    ],
  },
  {
    id: 'sounds',
    title: 'Piano and guitar sounds',
    items: [
      {
        name: 'Salamander Grand Piano V3',
        use: 'The grand piano you hear (Yamaha C5), with damper and pedal noises.',
        author: 'Alexander Holm',
        license: 'CC BY 3.0',
        licenseUrl: LIC.ccby3,
        url: 'https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html',
        note: 'Changed: 5 of the 16 velocity layers selected, trimmed, and converted to MP3 for faster loading.',
      },
      {
        name: 'Upright Piano KW',
        use: 'The upright piano sound.',
        author: 'FreePats project (freepats.zenvoid.org)',
        license: 'CC0 (public domain)',
        licenseUrl: LIC.cc0,
        url: 'https://freepats.zenvoid.org/Piano/',
        note: 'Converted to MP3.',
      },
      {
        name: 'EGFxSet (clean Stratocaster notes)',
        use: 'The strings of the Clean, Crunch and Distorted guitar sounds: every fret of every string, recorded straight from an electric guitar.',
        author: 'Hegel Pedroza, Gerardo Meza, Iran R. Roman',
        license: 'CC BY 4.0',
        licenseUrl: LIC.ccby4,
        url: 'https://zenodo.org/records/7044411',
        note: 'Changed: the notes of one pickup setting, cleaned of hum and hiss, trimmed, faded, loudness-matched, and converted to MP3.',
      },
      {
        name: 'NAM_models (Fender Twin and JCM2000 captures)',
        use: 'The amps of the Clean, Crunch and Distorted guitar sounds.',
        author: 'Tim R., in the collection of the Neural Amp Modeler community',
        license: 'GPL-3.0',
        licenseUrl: LIC.gpl3,
        url: 'https://github.com/pelennor2170/NAM_models',
        note: 'Changed: we fitted small filters and curves to three captures, so they play live in a browser (tools/guitar-amp in our source code).',
      },
      {
        name: 'guitarix (speaker cabinets)',
        use: 'The speakers of the Clean, Crunch and Distorted guitar sounds.',
        author: 'Hermann Meyer, Andreas Degert, Pete Shorthose, Steve Poskitt',
        license: 'GPL-2.0-or-later',
        licenseUrl: LIC.gpl2,
        url: 'https://github.com/brummer10/guitarix',
        note: 'Changed: two cabinet impulse responses, joined with the amps’ filters and a tone balance.',
      },
      {
        name: 'MuseScore_General (Steel Guitar)',
        use: 'The Acoustic guitar sound in the Guitar view.',
        author: 'S. Christian Collins, from FluidR3Mono by Michael Cowgill and FluidR3 by Frank Wen',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/',
        note: 'Changed: single notes played at two strengths, trimmed, faded, loudness-matched, and converted to MP3.',
      },
    ],
  },
  {
    id: 'fonts',
    title: 'Fonts & icons',
    items: [
      {
        name: 'Libre Franklin',
        use: 'Text on every page except the Piano Studio.',
        author: 'Pablo Impallari, Rodrigo Fuenzalida (The Libre Franklin Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/googlefonts/Libre-Franklin',
        note: 'Copyright 2020 The Libre Franklin Project Authors. Latin subset from Fontsource (MIT), self-hosted.',
      },
      {
        name: 'Newsreader',
        use: 'Page headings outside the Piano Studio.',
        author: 'Production Type (The Newsreader Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/productiontype/Newsreader',
        note: 'Copyright 2020 The Newsreader Project Authors. Latin subset from Fontsource (MIT), self-hosted.',
      },
      { name: 'Inter', use: 'Text in the Piano Studio and the Modern title page style.', author: 'Rasmus Andersson', license: 'SIL Open Font License 1.1', licenseUrl: LIC.ofl, url: 'https://rsms.me/inter/', note: 'Self-hosted through Fontsource (MIT).' },
      { name: 'JetBrains Mono', use: 'Numbers and times.', author: 'JetBrains', license: 'SIL Open Font License 1.1', licenseUrl: LIC.ofl, url: 'https://www.jetbrains.com/lp/mono/', note: 'Self-hosted through Fontsource (MIT).' },
      {
        name: 'Cinzel',
        use: 'Title pages of exported videos.',
        author: 'Natanael Gama (The Cinzel Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/NDISCOVER/Cinzel',
        note: 'Copyright 2020 The Cinzel Project Authors. Self-hosted through Fontsource (MIT); loaded only for title pages.',
      },
      {
        name: 'Playfair Display',
        use: 'Title pages of exported videos.',
        author: 'Claus Eggers Sørensen (The Playfair Display Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/clauseggers/Playfair-Display',
        note: 'Copyright 2017 The Playfair Display Project Authors, Reserved Font Name “Playfair Display”. Unmodified Fontsource files (MIT); loaded only for title pages.',
      },
      {
        name: 'Cormorant Garamond',
        use: 'Title pages of exported videos.',
        author: 'Christian Thalmann (The Cormorant Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/CatharsisFonts/Cormorant',
        note: 'Copyright 2015 The Cormorant Project Authors. Self-hosted through Fontsource (MIT); loaded only for title pages.',
      },
      {
        name: 'EB Garamond',
        use: 'Title pages of exported videos.',
        author: 'Georg Duffner, Octavio Pardo (The EB Garamond Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/octaviopardo/EBGaramond12',
        note: 'Copyright 2017 The EB Garamond Project Authors. Self-hosted through Fontsource (MIT); loaded only for title pages.',
      },
      {
        name: 'Great Vibes',
        use: 'The script font of title pages.',
        author: 'Robert Leuschke, TypeSETit (The Great Vibes Pro Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/googlefonts/great-vibes',
        note: 'Copyright 2010 The Great Vibes Pro Project Authors. Self-hosted through Fontsource (MIT); loaded only for title pages.',
      },
      {
        name: 'Oswald',
        use: 'The Bold style of title pages and thumbnails.',
        author: 'Vernon Adams and contributors (The Oswald Project Authors)',
        license: 'SIL Open Font License 1.1',
        licenseUrl: LIC.ofl,
        url: 'https://github.com/googlefonts/OswaldFont',
        note: 'Copyright 2016 The Oswald Project Authors. Self-hosted through Fontsource (MIT); loaded only for title pages and thumbnails.',
      },
      { name: 'Lucide', use: 'Icons.', author: 'Lucide contributors', license: 'ISC', licenseUrl: LIC.isc, url: 'https://lucide.dev' },
    ],
  },
  {
    id: 'libraries',
    title: 'Software libraries',
    items: [
      { name: 'React & React DOM', use: 'The user interface.', author: 'Meta and contributors', license: 'MIT', licenseUrl: LIC.mit, url: 'https://react.dev' },
      { name: 'React Router', use: 'Pages and navigation.', author: 'Remix Software and contributors', license: 'MIT', licenseUrl: LIC.mit, url: 'https://reactrouter.com' },
      { name: 'Zustand', use: 'App state.', author: 'Poimandres', license: 'MIT', licenseUrl: LIC.mit, url: 'https://github.com/pmndrs/zustand' },
      { name: 'TensorFlow.js', use: 'Runs the Basic Pitch model (WebGL / WebAssembly).', author: 'Google and contributors', license: 'Apache-2.0', licenseUrl: LIC.apache, url: 'https://www.tensorflow.org/js' },
      { name: 'ONNX Runtime Web', use: 'Runs the SCNet and Spleeter separation models, the piano models, the guitar models and both sheet-music readers (WebAssembly).', author: 'Microsoft and contributors', license: 'MIT', licenseUrl: LIC.mit, url: 'https://onnxruntime.ai' },
      { name: 'Mediabunny', use: 'Video export (MP4 / WebM) and decoding unusual file types.', author: 'Vanilagy', license: 'MPL-2.0', licenseUrl: LIC.mpl, url: 'https://mediabunny.dev' },
      { name: 'three.js', use: 'Draws the 3D guitar neck in the Guitar view.', author: 'three.js authors', license: 'MIT', licenseUrl: LIC.mit, url: 'https://threejs.org' },
      { name: 'alphaTab', use: 'Opens Guitar Pro tab files (.gp, .gpx, .gp5, .gp4, .gp3) when you import one.', author: 'Daniel Kuschny and contributors', license: 'MPL-2.0', licenseUrl: LIC.mpl, url: 'https://alphatab.net' },
      {
        name: 'Mediabunny AAC encoder (includes FFmpeg)',
        use: 'AAC audio for MP4 videos in browsers that can’t encode it themselves.',
        author: 'Vanilagy; FFmpeg developers',
        license: 'MPL-2.0; FFmpeg’s AAC encoder under LGPL-2.1+',
        licenseUrl: LIC.lgpl,
        url: 'https://github.com/Vanilagy/mediabunny',
        note: 'Unmodified FFmpeg source compiled to WebAssembly by the Mediabunny project; source at ffmpeg.org.',
      },
      { name: '@tonejs/midi', use: 'Reading and writing MIDI files.', author: 'Yotam Mann and contributors', license: 'MIT', licenseUrl: LIC.mit, url: 'https://github.com/Tonejs/Midi' },
      { name: 'idb', use: 'Saving your library in the browser (IndexedDB).', author: 'Jake Archibald', license: 'ISC', licenseUrl: LIC.isc, url: 'https://github.com/jakearchibald/idb' },
      {
        name: 'OpenSheetMusicDisplay',
        use: 'Draws the sheet music.',
        author: 'PhonicScore and contributors',
        license: 'BSD-3-Clause',
        licenseUrl: LIC.bsd3,
        url: 'https://opensheetmusicdisplay.org',
        note: 'Includes VexFlow (MIT, Mohit Muthanna Cheppudira), JSZip (MIT or GPL-3.0; used under MIT), loglevel and typescript-collections (MIT).',
      },
      {
        name: 'jsPDF',
        use: 'Makes the sheet-music PDF.',
        author: 'James Hall, yWorks and contributors',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://github.com/parallax/jsPDF',
        note: 'With @babel/runtime, fflate, fast-png and iobuffer (MIT), and pako (MIT and Zlib).',
      },
      {
        name: 'svg2pdf.js',
        use: 'Turns the drawn pages into PDF pages.',
        author: 'yWorks',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://github.com/yWorks/svg2pdf.js',
        note: 'With svgpath, cssesc, specificity and font-family-papandreou (MIT).',
      },
      {
        name: 'PDF.js',
        use: 'Opens PDF sheet music for the sheet-music readers; loaded only when you read a PDF.',
        author: 'Mozilla and contributors',
        license: 'Apache-2.0',
        licenseUrl: LIC.apache,
        url: 'https://mozilla.github.io/pdf.js/',
        note: 'pdfjs-dist 6.4.299. Includes image decoders compiled to WebAssembly: PDFium’s JBIG2 / CCITT decoder (BSD-3-Clause / Apache-2.0, The PDFium Authors), OpenJPEG (BSD-2-Clause) and qcms (MIT, Mozilla); their license texts are served next to them in /pdfjs/wasm/.',
      },
      {
        name: 'fflate',
        use: 'Opens compressed sheet-music files (.mxl, MuseScore .mscz) when you import them.',
        author: 'Arjun Barrett',
        license: 'MIT',
        licenseUrl: LIC.mit,
        url: 'https://github.com/101arrowz/fflate',
      },
      {
        name: 'MusicXML 4.0',
        use: 'The open sheet-music file format of the MusicXML download and of sheet-music imports.',
        author: 'W3C Music Notation Community Group',
        license: 'W3C Community Final Specification Agreement',
        licenseUrl: 'https://www.w3.org/community/about/agreements/final/',
        url: 'https://www.w3.org/2021/06/musicxml40/',
      },
      { name: 'Tailwind CSS & Vite', use: 'Styling and building the site (build tools only).', author: 'Tailwind Labs; Vite contributors', license: 'MIT', licenseUrl: LIC.mit, url: 'https://tailwindcss.com' },
    ],
  },
  {
    id: 'server',
    title: 'Optional processing server',
    intro: 'Only used if you run the self-hosted server for faster separation (its YouTube downloads are off by default and not used by the site).',
    items: [
      { name: 'yt-dlp', use: 'Fetching audio from YouTube links you have the rights to.', author: 'yt-dlp contributors', license: 'Unlicense', licenseUrl: LIC.unlicense, url: 'https://github.com/yt-dlp/yt-dlp' },
      { name: 'FFmpeg', use: 'Decoding and converting audio.', author: 'FFmpeg developers', license: 'LGPL-2.1+ (GPL for some builds)', licenseUrl: LIC.lgpl, url: 'https://ffmpeg.org' },
      { name: 'FastAPI & Uvicorn', use: 'The web server.', author: 'Sebastián Ramírez; Encode', license: 'MIT; BSD-3-Clause', licenseUrl: LIC.mit, url: 'https://fastapi.tiangolo.com' },
      { name: 'python-multipart', use: 'Receiving uploaded audio files.', author: 'Andrew Dunham, Marcelo Trylesinski and contributors', license: 'Apache-2.0', licenseUrl: LIC.apache, url: 'https://github.com/Kludex/python-multipart' },
      { name: 'ONNX Runtime & NumPy', use: 'Running SCNet on the server.', author: 'Microsoft; NumPy developers', license: 'MIT; BSD-3-Clause', licenseUrl: LIC.bsd3, url: 'https://onnxruntime.ai' },
    ],
  },
  {
    id: 'testing',
    title: 'Used to measure accuracy (not included in the app)',
    intro: 'These recordings, scores and reference models were used only to test Piano2Vision and produce the numbers on the Accuracy page.',
    items: [
      {
        name: 'MAESTRO dataset v3',
        use: 'Piano recordings with the exact keys pressed, to score note accuracy (its test recordings; its training recordings taught our Fast and Normal piano models, above).',
        author: 'Curtis Hawthorne et al., Google Magenta',
        license: 'CC BY-NC-SA 4.0',
        licenseUrl: LIC.ccbyncsa4,
        url: 'https://magenta.tensorflow.org/datasets/maestro',
      },
      { name: 'ASAP dataset', use: 'Aligned score of Chopin’s Ballade No. 1 (used to check an earlier measurement).', author: 'Francesco Foscarin et al.', license: 'CC BY-NC-SA 4.0', licenseUrl: LIC.ccbyncsa4, url: 'https://github.com/fosfrancesco/asap-dataset' },
      { name: 'Musopen', use: 'A public-domain solo piano recording (solo piano recording 4 on the Accuracy page).', author: 'Musopen', license: 'Public domain (CC0)', licenseUrl: LIC.cc0, url: 'https://musopen.org' },
      {
        name: 'High-resolution Piano Transcription (reference runs)',
        use: 'The original PyTorch version of the piano model above, used as a second opinion on recordings without an exact answer key and to check that our browser version gives the same notes.',
        author: 'Qiuqiang Kong, Bochen Li, Xuchen Song, Yuan Wan, Yuxuan Wang (ByteDance)',
        license: 'MIT (piano_transcription_inference); CC BY 4.0 (weights)',
        licenseUrl: LIC.ccby4,
        url: 'https://github.com/qiuqiangkong/piano_transcription_inference',
      },
      {
        name: 'Demucs',
        use: 'Made reference vocal and bass tracks for testing. Not used by the app (its weights are for research use only).',
        author: 'Alexandre Défossez et al., Meta AI',
        license: 'MIT (code); weights for research use only',
        url: 'https://github.com/facebookresearch/demucs',
      },
      { name: 'CREPE / torchcrepe', use: 'Pitch tracking of the singer and the bass on the reference tracks, to check the melody and the bass line.', author: 'Jong Wook Kim et al.; Max Morrison', license: 'MIT', licenseUrl: LIC.mit, url: 'https://github.com/maxrmorrison/torchcrepe' },
      {
        name: 'Slakh2100 (test songs)',
        use: '19 of its test songs, which no model of ours trained on, are the answer key for the band model.',
        author: 'Ethan Manilow, Gordon Wichern, Prem Seetharaman, Jonathan Le Roux',
        license: 'CC BY 4.0',
        licenseUrl: LIC.ccby4,
        url: 'https://github.com/ethman/slakh-utils',
      },
      {
        name: 'Gangqinpu',
        use: 'Played piano songs with their written scores: the answer key for bar lines, time signatures, pickups and key signatures (never used for training).',
        author: 'Published on Hugging Face by Wayne42',
        license: 'CC BY-NC-SA 4.0',
        licenseUrl: LIC.ccbyncsa4,
        url: 'https://huggingface.co/datasets/Wayne42/gangqinpu',
      },
      { name: 'GuitarSet & Guitar-TECHS (check clips)', use: 'Recorded guitar with string and fret answer keys, to score the guitar models.', author: 'Xi, Bittner, Pauwels, Ye, Bello; Pedroza Villalobos, Taheri, Abreu, Corey, Roman', license: 'CC BY 4.0', licenseUrl: LIC.ccby4, url: 'https://guitarset.weebly.com' },
      { name: 'mir_eval & librosa', use: 'Standard accuracy metrics and audio analysis (including the pYIN pitch tracker used as an independent second check).', author: 'Colin Raffel et al.; librosa developers', license: 'MIT; ISC', licenseUrl: LIC.mit, url: 'https://github.com/mir-evaluation/mir_eval' },
    ],
  },
];

/** People whose work inspired a part of Piano2Vision (nothing of theirs is copied or included). */
export const INSPIRATION: { name: string; text: string }[] = [
  {
    name: 'Rousseau',
    text: 'Pianist and YouTube creator. The video title page styles were inspired by the classical title cards in Rousseau’s videos. Piano2Vision is not affiliated with Rousseau, and no logos or artwork were copied.',
  },
];

/** Made specifically for Piano2Vision (no third-party assets). */
export const ORIGINAL_WORK = [
  'All 13 note decal patterns (meadow, sakura, galaxy …) are drawn by code written for Piano2Vision.',
  'The title pages’ flower pattern, ornaments, light streaks and sparkles are drawn by code written for Piano2Vision (no images from others).',
  'Background scenes, light bursts, sparkle dust and key lighting are generated by our own renderer.',
  'The reverb rooms are synthesized. No recorded impulse responses are used.',
  'The demo song is J. S. Bach’s Prelude in C major, BWV 846 (public domain), written out in code.',
];
