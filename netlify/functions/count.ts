/**
 * /api/count: adds one to the anonymous import or export counts (netlify/share/counts.ts; sent by
 * src/lib/countUse.ts). The rate limit is Netlify's, at its edge, and so is the country: this code never looks
 * at the address, or at anything finer than the country.
 */
import type { Config, Context } from '@netlify/functions';
import { handleCount } from '../share/counts';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request, context: Context): Promise<Response> =>
  handleCount(req, { kv: await blobsKV(shareStoreFor(req.url)), country: context.geo?.country?.code });

export const config: Config = {
  path: '/api/count',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
