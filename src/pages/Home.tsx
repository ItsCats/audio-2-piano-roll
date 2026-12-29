import { useNavigate, Link } from 'react-router-dom';
import { PlayCircle, MonitorSpeaker, Music2, Keyboard, ArrowRight, Upload, Gauge, Film, MonitorPlay, PenLine } from 'lucide-react';
import { YOUTUBE_CHANNEL_URL, YOUTUBE_DEMO_URL } from '../lib/social';
import { Dropzone } from '../components/import/Dropzone';
import { SongCard } from '../components/SongCard';
import { useLibrary } from '../state/libraryStore';
import { useImport } from '../state/importStore';
import { Button } from '../components/ui';
import { toast } from '../state/toastStore';
import { MovedBanner } from '../components/MovedBanner';
import { LanguagePicker } from '../components/layout/Language';
import { HOME, LANDING_PAGES } from '../seo/catalog';
import { Faqs } from '../components/seo/Faqs';

export function HomePage() {
  const songs = useLibrary((s) => s.songs);
  const navigate = useNavigate();
  const importFile = useImport((s) => s.importFile);
  const importDemo = useImport((s) => s.importDemo);
  const recent = songs.slice(0, 8);

  const onFile = (f: File) => {
    void importFile(f);
    navigate('/import');
  };

  const actions = [
    {
      icon: PlayCircle,
      title: 'Try the demo',
      text: 'Bach’s Prelude in C. A good way to poke around the Studio.',
      onClick: async () => {
        try {
          const id = await importDemo();
          navigate(`/studio/${id}`);
        } catch (e) {
          toast.error('Could not create demo', (e as Error).message);
        }
      },
    },
    { icon: MonitorSpeaker, title: 'Record what’s playing', text: 'Record a song playing in another tab on your computer.', onClick: () => navigate('/import?tab=computer') },
    { icon: Music2, title: 'Import MIDI or sheet music', text: 'MIDI, MusicXML or MuseScore files. The notes come out exactly right.', onClick: () => navigate('/import?tab=midi') },
    { icon: PenLine, title: 'Write music', text: 'Start from blank sheet music and write your own piece, note by note.', onClick: () => navigate('/import?tab=write') },
    { icon: Keyboard, title: 'Connect a MIDI keyboard', text: 'Play along and see how many notes you hit, and how on time you were.', onClick: () => navigate('/settings#midi') },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-5 py-8 md:px-10 md:py-12">
        <LanguagePicker className="-mb-6 self-end md:hidden" />
        <MovedBanner />
        <section className="grid items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div className="animate-fade-in">
            <p className="text-[12px] font-semibold tracking-[0.14em] text-accent-400 uppercase">Free · No sign-up</p>
            <h1 className="mt-3 text-[34px] leading-[1.1] font-semibold tracking-tight text-ink-50 md:text-[44px]">
              Turn any song into <span className="text-ink-300">piano notes you can play.</span>
            </h1>
            <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-ink-300">
              Drop in a song (MP3, WAV or a video) and Piano2Vision works out the piano notes, then shows them falling onto a keyboard,
              Synthesia-style, so you can learn it by watching. You also get a real grand piano sound, Easy, Medium and Hard versions,
              editing, practice tools, and MIDI, sheet music and video export. Whole songs, no sign-up, and your music isn’t uploaded unless you choose to share a link.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button variant="primary" size="lg" onClick={() => navigate('/import')} icon={<Upload size={18} />}>
                Import music
              </Button>
              <Button variant="subtle" size="lg" onClick={actions[0].onClick} icon={<PlayCircle size={18} />}>
                Play the demo
              </Button>
            </div>
            <div className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-[12.5px] text-ink-300">
              <span className="flex items-center gap-1.5"><Gauge size={14} className="text-accent-400" /> Works in your browser</span>
              <span className="flex items-center gap-1.5"><Music2 size={14} className="text-accent-400" /> Easy · Medium · Hard</span>
              <span className="flex items-center gap-1.5"><Film size={14} className="text-accent-400" /> Save it as a 1080p video</span>
            </div>
            <p className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-ink-300">
              <MonitorPlay size={15} className="text-accent-400" />
              <a href={YOUTUBE_DEMO_URL} target="_blank" rel="noopener noreferrer" className="focus-ring rounded text-accent-400 hover:text-accent-300">
                Watch the 2-minute demo
              </a>
              <span aria-hidden="true">·</span>
              <a href={YOUTUBE_CHANNEL_URL} target="_blank" rel="noopener noreferrer" className="focus-ring rounded text-accent-400 hover:text-accent-300">
                Tutorials on YouTube
              </a>
            </p>
          </div>
          <Dropzone onFile={onFile} />
        </section>

        {recent.length > 0 && (
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold tracking-wide text-ink-200">Recent songs</h2>
              <Link to="/library" className="flex items-center gap-1 text-[12.5px] text-accent-400 hover:text-accent-300">
                Library <ArrowRight size={14} />
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {recent.map((s) => (
                <SongCard key={s.id} song={s} />
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="text-[19px] font-semibold tracking-tight text-ink-50">{HOME.stepsTitle}</h2>
          <ol className="mt-4 grid gap-3 md:grid-cols-3">
            {HOME.steps.map((st, i) => (
              <li key={st.name} id={`step-${i + 1}`} className="flex gap-3 rounded-xl border border-ink-800 bg-ink-900/50 p-4">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-800 text-[13px] font-semibold text-accent-300">{i + 1}</span>
                <span className="text-[14px] leading-relaxed text-ink-300">
                  <strong className="font-semibold text-ink-100">{st.name}.</strong> {st.text}
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {HOME.pictures.map((p) => (
              <figure key={p.src}>
                <img src={p.src} alt={p.alt} width={1120} height={580} loading="lazy" decoding="async" className="h-auto w-full rounded-xl border border-ink-700" />
                <figcaption className="mt-2 text-[13px] text-ink-300">{p.caption}</figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink-200">Ways to start</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {actions.map((a) => (
              <button
                key={a.title}
                onClick={a.onClick}
                className="focus-ring group flex flex-col gap-2 rounded-xl border border-ink-700 bg-ink-850 p-4 text-left transition-colors hover:border-ink-600 hover:bg-ink-800"
              >
                <a.icon size={20} className="text-accent-400" strokeWidth={1.8} />
                <span className="text-[14px] font-medium text-ink-50">{a.title}</span>
                <span className="text-[12.5px] leading-relaxed text-ink-300">{a.text}</span>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink-200">{HOME.guidesTitle}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {LANDING_PAGES.map((p) => (
              <Link
                key={p.path}
                to={p.path}
                className="focus-ring group flex flex-col gap-1.5 rounded-xl border border-ink-800 bg-ink-900/50 p-4 transition-colors hover:border-ink-600 hover:bg-ink-800"
              >
                <span className="flex items-center gap-1.5 text-[14px] font-medium text-ink-50">
                  {p.nav} <ArrowRight size={14} className="text-ink-400 transition-transform group-hover:translate-x-0.5" />
                </span>
                <span className="text-[12.5px] leading-relaxed text-ink-300">{p.description}</span>
              </Link>
            ))}
          </div>
        </section>

        <div className="max-w-3xl">
          <Faqs faqs={HOME.faqs} />
        </div>
      </div>
    </div>
  );
}
