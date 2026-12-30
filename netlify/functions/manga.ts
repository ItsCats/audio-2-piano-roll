/**
 * POST /api/manga: a manga recommendation for the owner (netlify/share/manga.ts), read on the admin page (/admin).
 * The rate limit is Netlify's, at its edge: this code never looks at the address.
 */
import type { Config } from '@netlify/functions';
import { handleManga } from '../share/manga';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request): Promise<Response> => handleManga(req, { kv: await blobsKV(shareStoreFor(req.url)) });

export const config: Config = {
  path: '/api/manga',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
