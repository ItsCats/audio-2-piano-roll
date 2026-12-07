/**
 * Once a day: deletes the share and report counts of earlier days (hashed IPs, netlify/share/core.ts
 * sweepRates), as the Privacy page promises. Scheduled functions run only on published deploys.
 */
import type { Config } from '@netlify/functions';
import { sweepRates } from '../share/core';
import { blobsKV } from '../share/store';

export default async (): Promise<Response> => {
  const deleted = await sweepRates(await blobsKV(), Date.now());
  console.log(`share-cleanup: ${deleted} old daily counts deleted`);
  return new Response(null, { status: 204 });
};

export const config: Config = { schedule: '@daily' };
