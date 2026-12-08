/**
 * /api/share-admin: the owner's tools for share links (Authorization: Bearer <ADMIN_TOKEN>): list
 * reports, look up a link or a sharer, remove or restore a link, block a repeat infringer, see whether
 * email alerts are set up and send a test email. The admin page (/admin, src/pages/Admin.tsx) uses it.
 * See netlify/share/core.ts handleAdmin and docs/DEPLOYMENT.md ("Share links").
 */
import type { Config, Context } from '@netlify/functions';
import { handleAdmin } from '../share/core';
import { blobsKV, shareStoreFor } from '../share/store';
import { purgeShares } from '../share/purge';

export default async (req: Request, context: Context): Promise<Response> => handleAdmin(req, { kv: await blobsKV(shareStoreFor(req.url)), ip: context.ip, purge: purgeShares });

export const config: Config = { path: '/api/share-admin' };
