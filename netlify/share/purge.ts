/** Drops a share link's cached answers (the API's and the page's) from Netlify's CDN, by cache tag. */
import { cacheTag } from './core';

export async function purgeShares(ids: string[]): Promise<void> {
  const { purgeCache } = await import('@netlify/functions');
  await purgeCache({ tags: ids.map(cacheTag) });
}
