/**
 * Share links: POST /api/share makes one (from the app only: same-site Origin), GET /api/share/:id
 * reads one (public, cached), DELETE /api/share/:id with the X-Delete-Token header deletes one.
 * The work is in netlify/share/core.ts; data lives in Netlify Blobs (store "shares").
 */
import type { Config, Context } from '@netlify/functions';
import { handleShare } from '../share/core';
import { blobsKV, shareStoreFor } from '../share/store';
import { purgeShares } from '../share/purge';

export default async (req: Request, context: Context): Promise<Response> =>
  handleShare(req, { kv: await blobsKV(shareStoreFor(req.url)), ip: context.ip, purge: purgeShares }, context.params?.id);

export const config: Config = { path: ['/api/share', '/api/share/:id'] };
