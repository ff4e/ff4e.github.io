/**
 * The messages the game sends to the play-statistics Worker (`stats/worker.ts`), and the
 * Worker's check on what arrives. Shared so the two ends cannot disagree on the shape.
 */
import { ROOMS } from '../data/roomTable.js';
import type { VisitReport } from './roomVisit.js';

export const PLATFORMS = ['web', 'ios', 'android', 'desktop'] as const;
export type StatsPlatform = (typeof PLATFORMS)[number];

/**
 * What was opened. `redirect` is an iPhone or iPad that asked for the game and was sent to
 * the About page instead (`src/entry.ts`), which then does not report itself as well.
 */
export const PAGES = ['game', 'about', 'redirect'] as const;
export type StatsPage = (typeof PAGES)[number];

export interface SessionEvent {
  type: 'session';
  session: string;
  page: StatsPage;
  platform: StatsPlatform;
  version: string;
  touch: boolean;
  /** Host name of the linking site (our own, from one page to another), or ''. */
  referrer: string;
}

export interface VisitEvent extends VisitReport {
  type: 'visit';
  session: string;
  seq: number;
}

export type StatsEvent = SessionEvent | VisitEvent;

const MAX_COUNT = 1_000_000;
const DAY_SECONDS = 86_400;

/**
 * Read one message off the wire, or null. The endpoint is public, so this takes nothing on
 * trust: only the known fields are kept, each within the range the game could produce.
 */
export function parseStatsEvent(body: string): StatsEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  const { session } = e;
  if (typeof session !== 'string' || !/^[0-9a-f]{32}$/.test(session)) return null;

  if (e.type === 'session') {
    const platform = PLATFORMS.find((p) => p === e.platform);
    const page = PAGES.find((p) => p === (e.page ?? 'game')); // absent before 1.0.59
    if (!platform || !page || typeof e.touch !== 'boolean') return null;
    if (typeof e.version !== 'string' || !/^[\w.-]{1,20}$/.test(e.version)) return null;
    if (typeof e.referrer !== 'string' || !/^[\w.:[\]-]{0,253}$/.test(e.referrer)) return null;
    return { type: 'session', session, page, platform, version: e.version, touch: e.touch, referrer: e.referrer };
  }

  if (e.type !== 'visit') return null;
  const int = (v: unknown, min: number, max: number): v is number =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
  const { seq, room, seconds, moves, undos, restarts, deaths, solved, solution, first, progress, ended } = e;
  if (!int(seq, 1, MAX_COUNT) || !int(room, 1, ROOMS.length) || !int(seconds, 0, 7 * DAY_SECONDS)) return null;
  if (!int(moves, 0, MAX_COUNT) || !int(undos, 0, MAX_COUNT) || !int(restarts, 0, MAX_COUNT) || !int(deaths, 0, MAX_COUNT)) return null;
  if (typeof solved !== 'boolean' || typeof first !== 'boolean' || typeof ended !== 'boolean') return null;
  if (!int(progress, 0, ROOMS.length)) return null;
  if (solved ? !int(solution, 0, MAX_COUNT) : solution !== null) return null;
  return {
    type: 'visit', session, seq, room, seconds, moves, undos, restarts, deaths, solved,
    solution: solution as number | null, first, progress, ended,
  };
}
