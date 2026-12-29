/**
 * What the anonymous import and export counts can say (src/lib/countUse.ts sends them, netlify/share/counts.ts
 * keeps them, the Privacy page lists them: "Import and export counts"). Nothing else is ever sent or accepted;
 * the country and the hour are added by the server.
 */
export const USE_KINDS = {
  import: ['audio', 'recording', 'midi', 'sheet'],
  export: ['video', 'pdf', 'midi', 'musicxml', 'wav', 'tab', 'project'],
  /** an import that failed, and why (countUse.ts failReason) */
  fail: ['memory', 'file', 'too-long', 'download', 'no-notes', 'storage', 'closed', 'other'],
  /** the answer to "What type of music is it?" (components/import/MusicQuestion.tsx), if someone gives one */
  music: ['pop', 'rock', 'classical', 'anime', 'game', 'film', 'jazz', 'hiphop', 'electronic', 'folk', 'own', 'other'],
} as const;

/** the kind of device, and what an import was turned into */
export const USE_DEVICES = ['phone', 'tablet', 'computer'] as const;
export const USE_PARTS = ['piano', 'cover', 'guitar'] as const;
export type UseDevice = (typeof USE_DEVICES)[number];
export type UsePart = (typeof USE_PARTS)[number];
/** what is counted next to the type, each on its own */
export type UseBy = 'country' | 'device' | 'part' | 'hour' | 'type';

/** the two the Usage tab compares */
export type UseEvent = 'import' | 'export';
export type CountEvent = keyof typeof USE_KINDS;
export type ImportKind = (typeof USE_KINDS)['import'][number];
export type ExportKind = (typeof USE_KINDS)['export'][number];

export type FailReason = (typeof USE_KINDS)['fail'][number];
export type MusicKind = (typeof USE_KINDS)['music'][number];

export const isUseEvent = (x: unknown): x is CountEvent => typeof x === 'string' && Object.hasOwn(USE_KINDS, x);
export const isUseKind = (event: CountEvent, kind: unknown): boolean => (USE_KINDS[event] as readonly unknown[]).includes(kind);
