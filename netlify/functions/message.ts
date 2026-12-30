/**
 * POST /api/message: a review or a manga recommendation for the owner (netlify/share/messages.ts), read on the admin page (/admin).
 * The rate limit is Netlify's, at its edge: this code never looks at the address.
 */
import type { Config } from '@netlify/functions';
import { handleMessage } from '../share/messages';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request): Promise<Response> => handleMessage(req, { kv: await blobsKV(shareStoreFor(req.url)) });

export const config: Config = {
  path: '/api/message',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
