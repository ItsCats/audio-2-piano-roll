/**
 * What the anonymous import and export counts can say (src/lib/countUse.ts sends them, netlify/share/counts.ts
 * keeps them, the Privacy page lists them: "Import and export counts"). Nothing else is ever sent or accepted.
 */
export const USE_KINDS = {
  import: ['audio', 'recording', 'midi', 'sheet'],
  export: ['video', 'pdf', 'midi', 'musicxml', 'wav', 'tab', 'project'],
} as const;

export type UseEvent = keyof typeof USE_KINDS;
export type ImportKind = (typeof USE_KINDS)['import'][number];
export type ExportKind = (typeof USE_KINDS)['export'][number];

export const isUseEvent = (x: unknown): x is UseEvent => x === 'import' || x === 'export';
export const isUseKind = (event: UseEvent, kind: unknown): boolean => (USE_KINDS[event] as readonly unknown[]).includes(kind);
