/**
 * /api/count: adds one to the anonymous import or export counts (netlify/share/counts.ts; sent by
 * src/lib/countUse.ts). The rate limit is Netlify's, at its edge: this code never looks at the address.
 */
import type { Config } from '@netlify/functions';
import { handleCount } from '../share/counts';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request): Promise<Response> => handleCount(req, { kv: await blobsKV(shareStoreFor(req.url)) });

export const config: Config = {
  path: '/api/count',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
