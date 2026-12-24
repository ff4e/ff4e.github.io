/**
 * Cloudflare Web Analytics: page views, browsers and page speed for the website, beside our
 * own statistics (`stats.ts`). Cookieless.
 *
 * Loaded ONLY by a production build given the site's token at build time as
 * `VITE_CF_BEACON_TOKEN`, which the website's deploy alone does. When the site is switched
 * off in Cloudflare's dashboard its token is answered with a 404 that nobody sees, which is
 * how this once recorded nothing for weeks: if the numbers stop, look at the `/cdn-cgi/rum`
 * request in the browser first.
 */
export function initWebAnalytics(): void {
  const token = import.meta.env.VITE_CF_BEACON_TOKEN;
  if (!import.meta.env.PROD || !token) return;
  const s = document.createElement('script');
  s.type = 'module';
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  s.setAttribute('data-cf-beacon', JSON.stringify({ token }));
  document.head.appendChild(s);
}
