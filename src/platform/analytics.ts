/**
 * Play statistics (platform layer): one message when the game opens and one per room visit,
 * to our own Cloudflare Worker (`stats/`), which stores them and draws the dashboard.
 *
 * Sent ONLY by a production build and ONLY when the Worker's origin is supplied at build
 * time as `VITE_STATS_URL`. The website's deploy supplies it; dev runs and the app builds
 * do not, and send nothing — `public/privacy.html` says so, and has to change first if
 * that ever does.
 *
 * Nothing here identifies a player. `session` is random, lives in memory and is gone with
 * the page: it ties the visits of one sitting together and cannot recognise a return.
 * Nothing is stored on the device for this, and no cookie is set.
 */
import type { VisitReport } from '../core/roomVisit.js';
import type { SessionEvent, StatsEvent, VisitEvent } from '../core/statsEvents.js';
import { desktopHost } from './desktopHost.js';
import { nativePlatform } from './nativeHost.js';

export function initAnalytics(
  onVisit: (sink: (seq: number, report: VisitReport) => void) => void,
  snapshotVisit: () => void,
): void {
  const origin = import.meta.env.VITE_STATS_URL;
  if (!import.meta.env.PROD || !origin) return;
  const url = `${origin}/event`;
  // A string body goes as text/plain, which needs no CORS preflight. A beacon outlives the
  // page, and a refused or blocked one is dropped without the game noticing.
  const send = (event: StatsEvent): void => void navigator.sendBeacon(url, JSON.stringify(event));

  const session = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const start: SessionEvent = {
    type: 'session',
    session,
    platform: nativePlatform() ?? (desktopHost() ? 'desktop' : 'web'),
    version: __APP_VERSION__,
    touch: matchMedia('(pointer: coarse)').matches,
    referrer: referrerHost(),
  };
  send(start);

  let last = '';
  onVisit((seq, report) => {
    const event: VisitEvent = { type: 'visit', session, seq, ...report };
    // Leaving a page fires both events below, with nothing new in the second.
    const key = JSON.stringify(event);
    if (key === last) return;
    last = key;
    send(event);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) snapshotVisit();
  });
  window.addEventListener('pagehide', snapshotVisit);
}

/** The site that linked here, without the page: enough to see where players come from. */
function referrerHost(): string {
  try {
    const host = new URL(document.referrer).hostname;
    return host === location.hostname ? '' : host;
  } catch {
    return '';
  }
}
