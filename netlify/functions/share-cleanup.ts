/**
 * Once a day: deletes the share, report and alert-email counts of earlier days (hashed IPs, netlify/share/core.ts
 * sweepRates) and the removed links, reports and notices older than 3 years (sweepOld), as the Privacy
 * page promises. Scheduled functions run only on published deploys.
 */
import type { Config } from '@netlify/functions';
import { sweepOld, sweepRates } from '../share/core';
import { blobsKV } from '../share/store';

export default async (): Promise<Response> => {
  const kv = await blobsKV();
  const deleted = await sweepRates(kv, Date.now());
  const expired = await sweepOld(kv, Date.now());
  console.log(`share-cleanup: ${deleted} old daily counts and ${expired} records older than 3 years deleted`);
  return new Response(null, { status: 204 });
};

export const config: Config = { schedule: '@daily' };
