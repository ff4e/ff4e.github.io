/**
 * What a room does with a conversation an undo makes it say again — a port addition.
 *
 * The original has no undo. A conversation it says once (a remark, an aside) it says again
 * only after a restart, and then the room's own `pokus` rules answer the repeat. An undo
 * that takes the conversation back lets its trigger fire again, and a conversation with one
 * version is then heard word for word as often as the player undoes past it. Which of those
 * repeats are worth hearing is a judgement per conversation, made in the lines studio
 * (`npm run studio:lines`) and kept in `src/data/undoRepeats.json`.
 *
 * A conversation is what a room queues in one go when a trigger fires: the entries enqueued
 * on one tick (or into an empty queue), named by its first spoken line, the opener. It
 * counts as heard once its last spoken line has finished; one an undo or a death cut short
 * is not, and plays in full next time. A decision applies only to a play of a heard
 * conversation that follows an undo which took its opener back (`HeardLines.isOwed`); a
 * repeat from a timer, a restart or a death stays as in 1998. With no entry for a
 * conversation nothing changes.
 */
import table from '../data/undoRepeats.json';
import type { HeardLines } from './heardLines.js';

export type RepeatMode = 'replay' | 'skip' | 'once' | 'alt' | 'backoff' | 'p50' | 'p25';
export interface RepeatDecision {
  mode: RepeatMode;
  /** For `alt`: fish lines (`-m-` little, `-v-` big) said in place of the conversation. */
  alt?: string[];
}

/** One dialogue-queue entry (`Script.addd`). */
export interface QueueEntry<S> {
  delay: number;
  zvuk: string;
  prior: number;
  promSet?: (val: number, s: S) => void;
  /** The conversation the entry was queued in. */
  block?: number;
  /** The conversation's first spoken line. */
  opens?: boolean;
  /** For a spoken line, the opener of its conversation. */
  opener?: string;
}

/** A spoken line, not a `set`, `del` or `ANIM`/`ANIMWAIT` entry. */
export const spoken = (zvuk: string): boolean => zvuk !== 'set' && zvuk !== 'del' && !zvuk.startsWith('ANIM');

let decisions: Readonly<Record<string, RepeatDecision>> = table as Record<string, RepeatDecision>;
/** Replace the decision table (tests). */
export function setUndoRepeatDecisions(t: Readonly<Record<string, RepeatDecision>>): void {
  decisions = t;
}
export function undoRepeatDecisions(): Readonly<Record<string, RepeatDecision>> {
  return decisions;
}

export interface UndoRepeatEvent {
  opener: string;
  /** How many times an undo has now made this opener come again. */
  n: number;
  lines: { name: string; prior: number }[];
}
let observer: ((e: UndoRepeatEvent) => void) | null = null;
/** Hear about every undo repeat, whatever its decision (the undo-repeat scan). */
export function setUndoRepeatObserver(fn: ((e: UndoRepeatEvent) => void) | null): void {
  observer = fn;
}

/** Global, so an entry carried across a rebuild (`adoptDialogue`) keeps a unique id. */
let nextBlock = 0;

/** Stamps queue entries with their conversation (`Script.addd`). */
export class Conversations {
  private readonly first = nextBlock + 1;
  private tick = NaN;
  private id = 0;
  private opener: string | null = null;

  stamp<S>(e: QueueEntry<S>, tick: number, queueEmpty: boolean): QueueEntry<S> {
    if (queueEmpty || tick !== this.tick) {
      this.id = ++nextBlock;
      this.tick = tick;
      this.opener = null;
    }
    e.block = this.id;
    if (!spoken(e.zvuk)) return e;
    if (this.opener === null) {
      e.opens = true;
      this.opener = e.zvuk;
    }
    e.opener = this.opener;
    return e;
  }

  /** Was conversation `block` queued by this script, not carried over from another? */
  owns(block: number): boolean {
    return block >= this.first;
  }
}

/** `queue[0]`, a spoken line about to be said, is its conversation's last: the opener it
 *  ends, so that the conversation counts as heard once this line has finished. */
export function endsConversation<S>(queue: readonly QueueEntry<S>[]): string | null {
  const d = queue[0]!;
  return queue.some((e, i) => i > 0 && e.block === d.block && spoken(e.zvuk)) ? null : (d.opener ?? null);
}

/** A conversation's own decision, else its family's: the opener with its variant number
 *  replaced by `*` (`dir-hs-uvod*` for DIRY's five announcements). */
export function decisionFor(opener: string): RepeatDecision | undefined {
  return decisions[opener] ?? (/\d+$/.test(opener) ? decisions[opener.replace(/\d+$/, '*')] : undefined);
}

/** Little and big fish priorities: `MLUVI_MALA`, `MLUVI_VELKA` in script.ts. */
const fishPrior = (name: string): number | null => (name.includes('-m-') ? 1 : name.includes('-v-') ? 2 : null);

function plays(d: RepeatDecision, n: number, random: (n: number) => number): boolean {
  switch (d.mode) {
    case 'replay':
      return true;
    case 'once':
      return n === 1;
    case 'backoff':
      return (n & (n - 1)) === 0;
    case 'p50':
      return random(100) < 50;
    case 'p25':
      return random(100) < 25;
    default:
      return false;
  }
}

/**
 * `queue[0]` opens a conversation and is about to be said. If an undo took it back, apply
 * its decision to the whole conversation. Returns true when the queue was rewritten: the
 * caller then leaves `queue[0]` for the next tick.
 *
 * Skipping drops the spoken lines (and pure delays) but keeps the `set`/`ANIM` entries, and
 * a dropped line's callback still runs as its start and its end, so whatever the room waits
 * for still happens. The opener counts as said, so a later undo takes it back again.
 */
export function applyUndoRepeat<S extends { random(n: number): number }>(s: S, queue: QueueEntry<S>[], heard: HeardLines): boolean {
  const opener = queue[0]!;
  if (!heard.isOwed(opener.zvuk)) return false;
  let end = 1;
  while (end < queue.length && queue[end]!.block === opener.block) end++;
  const block = queue.slice(0, end);
  const n = heard.repeated(opener.zvuk);
  observer?.({ opener: opener.zvuk, n, lines: block.filter((e) => spoken(e.zvuk)).map((e) => ({ name: e.zvuk, prior: e.prior })) });
  const d = decisionFor(opener.zvuk);
  if (!d || plays(d, n, (k) => s.random(k))) return false;

  const alt = d.mode === 'alt' ? (d.alt ?? []).filter((l) => fishPrior(l) !== null) : [];
  const kept: QueueEntry<S>[] = [];
  for (const e of block) {
    if (e === opener) {
      for (const l of alt) kept.push({ delay: e.delay, zvuk: l, prior: fishPrior(l)!, block: e.block!, opener: e.zvuk });
    }
    if (!spoken(e.zvuk)) {
      if (e.zvuk !== 'del') kept.push(e);
    } else if (e.promSet) {
      kept.push({ delay: 0, zvuk: 'set', prior: e.prior, promSet: e.promSet, block: e.block! });
      kept.push({ delay: 0, zvuk: 'set', prior: 0, promSet: e.promSet, block: e.block! });
    }
  }
  heard.passOver(block.filter((e) => spoken(e.zvuk)).map((e) => e.zvuk));
  queue.splice(0, end, ...kept);
  return true;
}
