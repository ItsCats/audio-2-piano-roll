/**
 * POST /api/share-report: a report about a share link, or a copyright notice (takedown request),
 * stored for the owner to review (netlify/share/core.ts handleReport). Nothing is removed
 * automatically: the owner removes a link on the admin page (/admin) or with /api/share-admin
 * (docs/DEPLOYMENT.md). When ALERT_* is set, the owner also gets an email about it
 * (netlify/share/notify.ts), sent after the answer with context.waitUntil.
 */
import type { Config, Context } from '@netlify/functions';
import { handleReport } from '../share/core';
import { reportNotifier } from '../share/notify';
import { blobsKV, shareStoreFor } from '../share/store';

export default async (req: Request, context: Context): Promise<Response> => {
  const kv = await blobsKV(shareStoreFor(req.url));
  const waitUntil = typeof context.waitUntil === 'function' ? (p: Promise<unknown>) => context.waitUntil(p) : undefined;
  return handleReport(req, { kv, ip: context.ip, notify: reportNotifier({ kv, site: new URL(req.url).origin }), waitUntil });
};

export const config: Config = { path: '/api/share-report' };
