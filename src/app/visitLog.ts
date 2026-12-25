/**
 * The room visit in progress, for the play statistics (`src/platform/analytics.ts`).
 *
 * A visit begins and ends with the play clock (`persist.ts`), and `logicTick` ticks it, so
 * every host that runs the game's own flow is covered without wiring of its own. Nothing
 * leaves this module unless a host has asked for the reports with `onVisit`.
 *
 * Reached from `movement.ts`, which node-only tests import, and bundled into the TV host: no
 * DOM here, at any import depth, which is why `logicTick` passes in what it already knows.
 */
import { engine } from './gameState.js';
import { lengthOfRecord } from '../core/record.js';
import { RoomVisit } from '../core/roomVisit.js';
import type { VisitCounter, VisitReport } from '../core/roomVisit.js';

/** `seq` numbers the visits of one run of the game, so a snapshot and its final report match. */
export type VisitSink = (seq: number, report: VisitReport) => void;

let visit: RoomVisit | null = null;
let seq = 0;
let sink: VisitSink | null = null;

export function onVisit(fn: VisitSink): void {
  sink = fn;
}

export function beginVisit(room: number, solved: ReadonlySet<number>): void {
  seq++;
  visit = new RoomVisit(room, !solved.has(room), solved.size, engine, lengthOfRecord);
}

export function tickVisit(ms: number, demo: boolean, replay: boolean): void {
  visit?.tick(ms, engine, demo, replay);
}

export function noteVisit(what: VisitCounter): void {
  visit?.note(what);
}

/** Report the visit as it stands: a hidden tab may never come back to end it. */
export function snapshotVisit(): void {
  send(false);
}

export function endVisit(): void {
  send(true);
  visit = null;
}

function send(ended: boolean): void {
  const report = visit?.report(ended);
  if (report) sink?.(seq, report);
}
