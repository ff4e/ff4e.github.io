/**
 * The way out to our own statistics Worker (`stats/`): one message per page load here, and
 * the room visits through `analytics.ts`. Small and game-free, because the gate and the
 * About page load it too.
 *
 * Sent ONLY by a production build and ONLY when the Worker's origin is supplied at build
 * time as `VITE_STATS_URL`. The website's deploy supplies it; dev runs and the app builds
 * do not, and send nothing — `public/privacy.html` says so, and has to change first if
 * that ever does.
 *
 * Nothing here identifies a visitor. `session` is random, lives in memory and is gone with
 * the page: it ties the room visits of one sitting together and cannot recognise a return.
 * Nothing is stored on the device for this, and no cookie is set.
 */
import type { SessionEvent, StatsEvent, StatsPage } from '../core/statsEvents.js';
import { desktopHost } from './desktopHost.js';
import { nativePlatform } from './nativeHost.js';

export type StatsSender = (event: StatsEvent) => void;

/** Report that this page was opened. Null when this build reports nothing. */
export function reportPage(page: StatsPage): { session: string; send: StatsSender } | null {
  const origin = import.meta.env.VITE_STATS_URL;
  if (!import.meta.env.PROD || !origin) return null;
  // A string body goes as text/plain, which needs no CORS preflight. A beacon outlives the
  // page, and a refused or blocked one is dropped without the page noticing.
  const send: StatsSender = (event) => void navigator.sendBeacon(`${origin}/event`, JSON.stringify(event));
  const session = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const event: SessionEvent = {
    type: 'session',
    session,
    page,
    platform: nativePlatform() ?? (desktopHost() ? 'desktop' : 'web'),
    version: __APP_VERSION__,
    touch: matchMedia('(pointer: coarse)').matches,
    referrer: referrerHost(),
  };
  send(event);
  return { session, send };
}

/** The site that linked here, without the page: enough to see where visitors come from. */
export function referrerHost(): string {
  try {
    return new URL(document.referrer).hostname;
  } catch {
    return '';
  }
}
