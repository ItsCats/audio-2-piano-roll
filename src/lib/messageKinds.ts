/** What people can write to the owner on the site (components/layout/TellBox.tsx, netlify/share/messages.ts), and how long it can be. */
export const MESSAGE_MAX_CHARS = { review: 1000, manga: 300 } as const;
export type MessageKind = keyof typeof MESSAGE_MAX_CHARS;
export const isMessageKind = (x: unknown): x is MessageKind => typeof x === 'string' && Object.hasOwn(MESSAGE_MAX_CHARS, x);
