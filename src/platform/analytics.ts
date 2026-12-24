/**
 * Play statistics (platform layer): one message when the game opens and one per room visit,
 * to our own Cloudflare Worker. When anything is sent at all, and what it may say about the
 * visitor, is in `stats.ts`.
 */
import type { VisitReport } from '../core/roomVisit.js';
import type { VisitEvent } from '../core/statsEvents.js';
import { reportPage } from './stats.js';

export function initAnalytics(
  onVisit: (sink: (seq: number, report: VisitReport) => void) => void,
  snapshotVisit: () => void,
): void {
  const stats = reportPage('game');
  if (!stats) return;
  let last = '';
  onVisit((seq, report) => {
    const event: VisitEvent = { type: 'visit', session: stats.session, seq, ...report };
    // Leaving a page fires both events below, with nothing new in the second.
    const key = JSON.stringify(event);
    if (key === last) return;
    last = key;
    stats.send(event);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) snapshotVisit();
  });
  window.addEventListener('pagehide', snapshotVisit);
}
