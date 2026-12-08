/**
 * POST /api/share-report: a report about a share link, or a copyright notice (takedown request),
 * stored for the owner to review (netlify/share/core.ts handleReport). Nothing is removed
 * automatically: the owner removes a link with /api/share-admin (docs/DEPLOYMENT.md).
 */
import type { Config, Context } from '@netlify/functions';
import { handleReport } from '../share/core';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request, context: Context): Promise<Response> => handleReport(req, { kv: await blobsKV(shareStoreFor(req.url)), ip: context.ip });

export const config: Config = { path: '/api/share-report' };
