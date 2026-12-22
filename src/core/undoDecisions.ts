/**
 * What a conversation does when an undo brings it back and it has nothing new to say.
 *
 * `heardLines.ts` already prefers a version the player has not heard. What is left are the
 * repeats: every line was heard, and the undo made the trigger fire again. Those play again
 * unless `src/data/undoRepeats.json` decides otherwise, conversation by conversation. The
 * file is written by `npm run studio:lines` (tools/lines-studio); a conversation it does not
 * name is untouched, so an empty file is the game without this module.
 *
 * A conversation is what one trigger queues in one tick, known by the line it opens with.
 * The decision holds every line it can open with and every line it can contain, so it can be
 * told from another conversation queued in the same tick.
 */
import data from '../data/undoRepeats.json';
import type { DialogEntry, Script } from './script.js';

/** `once`: play it again once, then skip. `backoff`: play repeats 1, 2, 4, 8, ... `p50`, `p25`: by chance. */
export const MODES = ['skip', 'once', 'alt', 'backoff', 'p50', 'p25'] as const;
export type Mode = (typeof MODES)[number];

export interface Decision {
  mode: Mode;
  /** For `alt`: the fish line said instead. */
  alt?: string;
  openers: readonly string[];
  lines: readonly string[];
}
/** Room -> the conversation's first opener -> what was decided. */
export type Decisions = Readonly<Record<string, Readonly<Record<string, Decision>>>>;

const decided: Decisions = data as unknown as Decisions;

export const decisionsFor = (room: string): readonly Decision[] => Object.values(decided[room] ?? {});

export const isSpoken = (zvuk: string): boolean => zvuk !== 'set' && zvuk !== 'del' && !zvuk.startsWith('ANIM');

/** 1 = the little fish, 2 = the big one (MLUVI_*), 0 = nobody the player can be given a line for. */
export const fishOf = (line: string): number => ({ m: 1, v: 2 })[/-([mv])-/.exec(line)?.[1] ?? ''] ?? 0;

/** Does the `n`-th repeat (from 1) play? */
export function plays(mode: Mode, n: number, random: (n: number) => number): boolean {
  switch (mode) {
    case 'once':
      return n === 1;
    case 'backoff':
      return (n & (n - 1)) === 0;
    case 'p50':
      return random(2) === 0;
    case 'p25':
      return random(4) === 0;
    default:
      return false;
  }
}

/** The line to say instead of the conversation, '' for none, null to let it play. */
function instead(s: Script, d: Decision, names: readonly string[]): string | null {
  const h = s.heard;
  if (!h.broughtBack(d.openers)) return null;
  if (!names.every((name) => h.heard(name))) return null; // a version, or an ending, not heard yet
  if (plays(d.mode, h.countRepeat(d.openers[0]!), (n) => s.random(n))) return null;
  // Counts as said, so that the room's next version follows and a further undo takes it back too.
  h.skipped(names);
  const fish = d.mode === 'alt' && d.alt !== undefined ? fishOf(d.alt) : 0;
  return fish !== 0 && s.alive(fish === 1 ? 'little' : 'big') && !s.venku(fish === 1 ? 'little' : 'big') ? d.alt! : '';
}

/**
 * The conversation without its voices. Everything the room waits for still happens, in order
 * and after the same pauses: the sets and animations, and each line's own callback, told that
 * the line started and that it ended. Only the time the voices take is gone.
 */
function silence(entries: readonly DialogEntry[], line: string): DialogEntry[] {
  const out: DialogEntry[] = [];
  let say = line;
  for (const e of entries) {
    if (!isSpoken(e.zvuk)) {
      out.push(e);
      continue;
    }
    let delay = e.delay;
    if (say !== '') {
      out.push({ delay, zvuk: say, prior: fishOf(say) });
      say = '';
      delay = 0;
    }
    if (e.promSet) out.push({ delay, zvuk: 'set', prior: e.prior, promSet: e.promSet }, { delay: 0, zvuk: 'set', prior: 0, promSet: e.promSet });
    else if (delay > 0) out.push({ delay, zvuk: 'del', prior: 0 });
  }
  return out;
}

/** Decide over what was queued since the last call; `runScript` calls it around `prog`. */
export function reviewRepeats(s: Script, queue: DialogEntry[]): DialogEntry[] {
  const from = queue.findIndex((e) => !e.reviewed);
  if (from < 0) return queue;
  const out = queue.slice(0, from);
  let rest = queue.slice(from);
  while (rest.length > 0) {
    const opener = rest.find((e) => isSpoken(e.zvuk))?.zvuk;
    const d = opener === undefined ? undefined : s.decisions.find((x) => x.openers.includes(opener));
    const next = d ? rest.findIndex((e) => isSpoken(e.zvuk) && !d.lines.includes(e.zvuk)) : -1;
    const own = next < 0 ? rest : rest.slice(0, next);
    rest = next < 0 ? [] : rest.slice(next);
    const line = d ? instead(s, d, own.map((e) => e.zvuk).filter(isSpoken)) : null;
    out.push(...(line === null ? own : silence(own, line)));
  }
  for (const e of out) e.reviewed = true;
  return out;
}

/** The same for a line a room says at once, past the queue (`talkNow`). Returns what to say, '' for nothing. */
export function reviewNow(s: Script, name: string): string {
  const d = s.decisions.find((x) => x.openers.includes(name));
  if (!d) return name;
  const line = instead(s, d, [name]);
  if (line === null) s.heard.skipped([name]); // the queue's log does not see it, and an undo must
  return line ?? name;
}
