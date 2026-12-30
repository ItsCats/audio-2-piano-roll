/**
 * Once a day: deletes the share, report and alert-email counts of earlier days (hashed IPs, netlify/share/core.ts
 * sweepRates) and the removed links, reports and notices older than 3 years (sweepOld), as the Privacy
 * page promises, also the reviews and manga recommendations older than a year (netlify/share/messages.ts), and adds up the anonymous import and export counts of finished days (netlify/share/counts.ts
 * rollUpCounts). Scheduled functions run only on published deploys.
 */
import type { Config } from '@netlify/functions';
import { sweepOld, sweepRates } from '../share/core';
import { rollUpCounts } from '../share/counts';
import { sweepMessages } from '../share/messages';
import { SHARE_STORES, blobsKV } from '../share/store';

export default async (): Promise<Response> => {
  for (const name of SHARE_STORES) {
    const kv = await blobsKV(name);
    const deleted = await sweepRates(kv, Date.now());
    const expired = await sweepOld(kv, Date.now());
    const messages = await sweepMessages(kv, Date.now());
    const days = await rollUpCounts(kv, Date.now());
    console.log(`share-cleanup (${name}): ${deleted} old daily counts and ${expired} records older than 3 years deleted, ${messages} messages older than a year deleted, use counts of ${days} days added up`);
  }
  return new Response(null, { status: 204 });
};

export const config: Config = { schedule: '@daily' };
