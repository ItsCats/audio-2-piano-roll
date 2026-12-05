/**
 * Home in the look being tried out (src/lib/look.ts, ?look=new). Same sections and order as
 * Home.tsx: the start, ways to start, recent songs, the guides and the questions. The hero's picture
 * is the demo song falling onto a keyboard, and a song can be dropped anywhere on the hero.
 */
import { useState, type DragEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { PlayCircle, MonitorSpeaker, Music2, Keyboard, ArrowRight, Upload, MonitorPlay } from 'lucide-react';
import { YOUTUBE_DEMO_URL } from '../lib/social';
import { SongCard } from '../components/SongCard';
import { useLibrary } from '../state/libraryStore';
import { useImport } from '../state/importStore';
import { Button, cn } from '../components/ui';
import { toast } from '../state/toastStore';
import { MovedBanner } from '../components/MovedBanner';
import { HOME, LANDING_PAGES } from '../seo/catalog';
import { Faqs } from '../components/seo/Faqs';
import { FallingNotes } from '../components/home/FallingNotes';

export function HomeNew() {
  const songs = useLibrary((s) => s.songs);
  const navigate = useNavigate();
  const importFile = useImport((s) => s.importFile);
  const importDemo = useImport((s) => s.importDemo);
  const recent = songs.slice(0, 8);
  const [over, setOver] = useState(false);

  const playDemo = async () => {
    try {
      const id = await importDemo();
      navigate(`/studio/${id}`);
    } catch (e) {
      toast.error('Could not create demo', (e as Error).message);
    }
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    void importFile(f);
    navigate('/import');
  };

  const starts = [
    { icon: PlayCircle, title: 'Try the demo', text: 'Bach’s Prelude in C, a good way to look around the Studio', onClick: playDemo },
    { icon: MonitorSpeaker, title: 'Record what’s playing', text: 'Record a song playing in another tab on your computer', onClick: () => navigate('/import?tab=computer') },
    { icon: Music2, title: 'Import MIDI or sheet music', text: 'MIDI, MusicXML or MuseScore files, with every note exactly right', onClick: () => navigate('/import?tab=midi') },
    { icon: Keyboard, title: 'Connect a MIDI keyboard', text: 'Play along and see how many notes you hit, and how on time you were', onClick: () => navigate('/settings#midi') },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-16 px-5 py-8 md:gap-20 md:px-10 md:py-16">
        <MovedBanner />
        <section
          className="grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-12"
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
          onDrop={drop}
        >
          <div className="animate-fade-in">
            <h1 className="text-[36px] leading-[1.08] tracking-[-0.02em] text-balance text-ink-50 md:text-[56px] md:leading-[1.04]">{HOME.h1}</h1>
            <p className="mt-5 max-w-[36rem] text-[16px] leading-[26px] text-ink-300 md:text-[18px] md:leading-[28px]">
              Drop in an MP3, WAV or video. Piano2Vision writes out the piano notes and shows them falling onto a keyboard, so you can learn
              the song by watching. Free, no sign-up, and your music stays on your device.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button variant="primary" size="lg" onClick={() => navigate('/import')} icon={<Upload size={18} strokeWidth={1.5} />}>
                Import music
              </Button>
              <Button variant="subtle" size="lg" onClick={playDemo} icon={<PlayCircle size={18} strokeWidth={1.5} />}>
                Play the demo
              </Button>
            </div>
          </div>
          <figure className="min-w-0">
            <div className={cn('relative overflow-hidden rounded-2xl border transition-colors duration-150', over ? 'border-accent-500' : 'border-ink-700')}>
              <FallingNotes className="block aspect-[4/3] w-full" />
              {over && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-[15px] font-medium text-white">Drop to import this song</div>
              )}
            </div>
            <figcaption className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px] text-ink-400">
              <span>Bach, Prelude in C, the demo song. Left hand amber, right hand blue</span>
              <a
                href={YOUTUBE_DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="focus-ring inline-flex items-center gap-2 rounded text-ink-300 transition-colors hover:text-ink-50"
              >
                <MonitorPlay size={16} strokeWidth={1.5} /> Watch the 2-minute video
              </a>
            </figcaption>
          </figure>
        </section>

        <section>
          <h2 className="text-[24px] leading-tight text-ink-50">Ways to start</h2>
          <ul className="mt-4 grid border-t border-ink-700 md:grid-cols-2 md:gap-x-10">
            {starts.map((a) => (
              <li key={a.title} className="border-b border-ink-700">
                <button
                  onClick={a.onClick}
                  className="focus-ring group -mx-3 flex w-[calc(100%+24px)] items-start gap-3 rounded-[10px] px-3 py-4 text-left transition-colors duration-150 hover:bg-ink-800"
                >
                  <a.icon size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium text-ink-50">{a.title}</span>
                    <span className="mt-1 block text-[14px] leading-[20px] text-ink-300">{a.text}</span>
                  </span>
                  <ArrowRight size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400 transition-colors group-hover:text-ink-100" />
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <div className="flex items-baseline justify-between">
            <h2 className="text-[24px] leading-tight text-ink-50">Recent songs</h2>
            {songs.length > 0 && (
              <Link to="/library" className="focus-ring flex items-center gap-2 rounded text-[14px] text-ink-300 transition-colors hover:text-ink-50">
                Library <ArrowRight size={16} strokeWidth={1.5} />
              </Link>
            )}
          </div>
          {recent.length ? (
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {recent.map((s) => (
                <SongCard key={s.id} song={s} />
              ))}
            </div>
          ) : (
            <p className="mt-4 border-t border-ink-700 pt-4 text-[14px] text-ink-400">Nothing here yet. Songs you import show up here</p>
          )}
        </section>

        <section>
          <h2 className="text-[24px] leading-tight text-ink-50">{HOME.guidesTitle}</h2>
          <ul className="mt-4 grid border-t border-ink-700 md:grid-cols-2 md:gap-x-10">
            {LANDING_PAGES.map((p) => (
              <li key={p.path} className="border-b border-ink-700">
                <Link to={p.path} className="focus-ring group -mx-3 flex items-start gap-3 rounded-[10px] px-3 py-4 transition-colors duration-150 hover:bg-ink-800">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium text-ink-50">{p.nav}</span>
                    <span className="mt-1 block text-[14px] leading-[20px] text-ink-300">{p.description}</span>
                  </span>
                  <ArrowRight size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-ink-400 transition-colors group-hover:text-ink-100" />
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <div className="max-w-3xl">
          <Faqs faqs={HOME.faqs} />
        </div>
      </div>
    </div>
  );
}
