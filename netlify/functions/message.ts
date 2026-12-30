/**
 * POST /api/message: a review or a manga recommendation for the owner (netlify/share/messages.ts), read on the admin page (/admin).
 * When ALERT_* is set, the owner also gets an email about it (netlify/share/notify.ts), sent after the answer.
 * The rate limit is Netlify's, at its edge: this code never looks at the address.
 */
import type { Config, Context } from '@netlify/functions';
import { handleMessage } from '../share/messages';
import { messageNotifier } from '../share/notify';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request, context: Context): Promise<Response> => {
  const kv = await blobsKV(shareStoreFor(req.url));
  const waitUntil = typeof context.waitUntil === 'function' ? (p: Promise<unknown>) => context.waitUntil(p) : undefined;
  return handleMessage(req, { kv, notify: messageNotifier({ kv, site: new URL(req.url).origin }), waitUntil });
};

export const config: Config = {
  path: '/api/message',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
