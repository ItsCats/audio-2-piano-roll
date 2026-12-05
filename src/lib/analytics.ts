/**
 * Cloudflare Web Analytics: counts page visits on the live site (no cookies, no local storage; Privacy page,
 * "Visit counts"). Only on piano2vision.com: not on the old address, deploy previews or localhost, so the
 * numbers are the real site's. The beacon follows the app's page changes itself (single-page apps).
 * The Content-Security-Policy in netlify.toml allows its script (script-src) and its reports (connect-src https:).
 */
export const CF_ANALYTICS_TOKEN = 'def6a3cc2add45cc9d81a9b045d36631';
export const CF_BEACON_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';
export const ANALYTICS_HOST = 'piano2vision.com';

export const analyticsAllowed = (host: string): boolean => host.toLowerCase() === ANALYTICS_HOST;

/** Adds the beacon once, on the live site only; returns whether it was added. */
export function installAnalytics(doc: Document = document, host: string = location.hostname): boolean {
  if (!analyticsAllowed(host) || doc.querySelector(`script[src="${CF_BEACON_SRC}"]`)) return false;
  const s = doc.createElement('script');
  s.defer = true;
  s.src = CF_BEACON_SRC;
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: CF_ANALYTICS_TOKEN, spa: true }));
  doc.head.appendChild(s);
  return true;
}
