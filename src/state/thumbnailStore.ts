/**
 * Thumbnail maker settings (src/components/studio/ThumbnailDialog.tsx), saved in their own
 * localStorage key. The look is a title page look (src/lib/render/titleCard); the title, second line
 * and chosen moment are kept per song, the name along the bottom for every song.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_LOOK, MAX_SONGS, type TitleLook, type TitlePresetId } from '../lib/render/titleCard/types';
import { sanitizeLook } from '../lib/render/titleCard/settings';
import { MAX_SIZE, MIN_SIZE, type ThumbOptions, type ThumbPicture, type ThumbPlace } from '../lib/render/thumbnail';
import { debouncedStorage } from './titleCardStore';

export const THUMBNAIL_STORAGE_KEY = 'piano2vision-thumbnail';

export interface ThumbSongText {
  title?: string;
  line2?: string;
  /** song time of the frame (seconds); unset = the busiest moment */
  time?: number;
  at: number;
}

/** Glow around the title: none, the right-hand note color, or a color picked by the user. */
export type ThumbGlow = 'off' | 'notes' | 'custom';

export interface ThumbnailSettings extends Omit<ThumbOptions, 'glow'> {
  glow: ThumbGlow;
  /** for glow 'custom' */
  glowColor: string;
  /** 0..1 */
  glowStrength: number;
  /** the song's hands video under the notes, when it has one set up for the video export */
  hands: boolean;
  look: TitleLook;
  /** media id of the side picture (local only) */
  pictureId: string | null;
  /** name along the bottom (e.g. a channel name), the same for every song */
  name: string;
  songs: Record<string, ThumbSongText>;
}

export const DEFAULT_THUMBNAIL: ThumbnailSettings = {
  look: { ...DEFAULT_LOOK, preset: 'classic' },
  place: 'center',
  picture: 'none',
  pictureId: null,
  size: 1,
  dim: 0.4,
  sparkles: false,
  glow: 'off',
  glowColor: '#ff3b3b',
  glowStrength: 0.7,
  hands: true,
  name: '',
  songs: {},
};

const MAX_TEXT = 200;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : undefined);

/** Keeps the `max` most recently changed songs. */
function trim(songs: Record<string, ThumbSongText>, max = MAX_SONGS): Record<string, ThumbSongText> {
  const entries = Object.entries(songs);
  if (entries.length <= max) return songs;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, max));
}

/** Saved settings from storage (anything missing or wrong falls back to the default). */
export function sanitizeThumbnail(raw: unknown): ThumbnailSettings {
  const r = obj(raw);
  const songs: Record<string, ThumbSongText> = {};
  for (const [id, v] of Object.entries(obj(r.songs))) {
    if (!id || id.length > 200) continue;
    const s = obj(v);
    const time = num(s.time);
    const entry: ThumbSongText = { at: num(s.at) ?? 0 };
    const title = str(s.title);
    const line2 = str(s.line2);
    if (title !== undefined) entry.title = title;
    if (line2 !== undefined) entry.line2 = line2;
    if (time !== null && time >= 0) entry.time = time;
    songs[id] = entry;
  }
  const size = num(r.size);
  const dim = num(r.dim);
  const glowStrength = num(r.glowStrength);
  return {
    look: r.look === undefined ? DEFAULT_THUMBNAIL.look : sanitizeLook(r.look),
    place: (['center', 'top'] as ThumbPlace[]).includes(r.place as ThumbPlace) ? (r.place as ThumbPlace) : DEFAULT_THUMBNAIL.place,
    picture: (['none', 'left', 'right'] as ThumbPicture[]).includes(r.picture as ThumbPicture) ? (r.picture as ThumbPicture) : DEFAULT_THUMBNAIL.picture,
    pictureId: typeof r.pictureId === 'string' && r.pictureId.length > 0 && r.pictureId.length < 200 ? r.pictureId : null,
    size: size === null ? DEFAULT_THUMBNAIL.size : Math.min(MAX_SIZE, Math.max(MIN_SIZE, size)),
    dim: dim === null ? DEFAULT_THUMBNAIL.dim : Math.min(0.8, Math.max(0, dim)),
    sparkles: r.sparkles === true,
    glow: (['off', 'notes', 'custom'] as ThumbGlow[]).includes(r.glow as ThumbGlow) ? (r.glow as ThumbGlow) : DEFAULT_THUMBNAIL.glow,
    glowColor: typeof r.glowColor === 'string' && /^#[0-9a-f]{6}$/i.test(r.glowColor) ? r.glowColor : DEFAULT_THUMBNAIL.glowColor,
    glowStrength: glowStrength === null ? DEFAULT_THUMBNAIL.glowStrength : Math.min(1, Math.max(0, glowStrength)),
    hands: r.hands === undefined ? DEFAULT_THUMBNAIL.hands : r.hands === true,
    name: str(r.name) ?? '',
    songs: trim(songs),
  };
}

interface ThumbnailState extends ThumbnailSettings {
  set: (patch: Partial<Omit<ThumbnailSettings, 'songs' | 'look'>>) => void;
  setLook: (patch: Partial<TitleLook>) => void;
  /** a new style clears every tweak */
  applyPreset: (id: TitlePresetId) => void;
  setSong: (songId: string, patch: Partial<Omit<ThumbSongText, 'at'>>) => void;
  /** the song's title, second line and moment go back to their defaults */
  resetSong: (songId: string) => void;
  /** an uploaded image was deleted: stop using it */
  forgetMedia: (mediaId: string) => void;
}

export const useThumbnail = create<ThumbnailState>()(
  persist(
    (set) => ({
      ...DEFAULT_THUMBNAIL,
      set: (patch) => set(patch),
      setLook: (patch) => set((s) => ({ look: { ...s.look, ...patch } })),
      applyPreset: (preset) => set({ look: { ...DEFAULT_LOOK, preset } }),
      setSong: (songId, patch) =>
        set((s) => {
          const next: ThumbSongText = { ...s.songs[songId], ...patch, at: Date.now() };
          if (patch.time === undefined && 'time' in patch) delete next.time;
          return { songs: trim({ ...s.songs, [songId]: next }) };
        }),
      forgetMedia: (id) =>
        set((s) => ({
          pictureId: s.pictureId === id ? null : s.pictureId,
          look: { ...s.look, fillImageId: s.look.fillImageId === id ? null : s.look.fillImageId },
        })),
      resetSong: (songId) =>
        set((s) => {
          const songs = { ...s.songs };
          delete songs[songId];
          return { songs };
        }),
    }),
    {
      name: THUMBNAIL_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => debouncedStorage),
      partialize: (s) => ({ look: s.look, place: s.place, picture: s.picture, pictureId: s.pictureId, size: s.size, dim: s.dim, sparkles: s.sparkles, glow: s.glow, glowColor: s.glowColor, glowStrength: s.glowStrength, hands: s.hands, name: s.name, songs: s.songs }),
      merge: (persisted, current) => ({ ...current, ...sanitizeThumbnail(persisted) }),
    },
  ),
);
