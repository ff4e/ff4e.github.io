/**
 * Which lines this visit has heard, and which of them an undo took back.
 *
 * In 1998 the player heard a room's trigger again only by restarting, and the rooms answer a
 * repeat with the attempt number (`pokus`) and with dice: another version, a shorter one,
 * silence. Undo (a port addition) fires the same trigger again and leaves `pokus` alone, so
 * it repeated the first attempt's version word for word and the later ones never came
 * (DEUTSCHE's elk and "Ja ruskij los."). So a conversation an undo brings back counts as its
 * next attempt (`attemptFor`), and the dice prefer a version not heard yet (`pick`).
 *
 * It counts per conversation, not per room: one the player has not heard keeps its first
 * version whatever else was undone. A line counts as heard once it has been said to its end.
 * With nothing taken back, `attemptFor` is `pokus` and `pick` is the plain draw, one random
 * number each, so play without undo is the original's.
 *
 * One log serves the visit, across every rebuild an undo makes. A room change, the player's
 * Restart and a load start it again (`clearUndoHistory` in gameState.ts, `loadUndoHistory`).
 */
import type { Script } from './script.js';

export class HeardLines {
  /** Lines said to the end, in order. An undo point keeps the length it was banked at. */
  private log: string[] = [];
  /** Where this attempt starts in `log`: a death's restart keeps the ended attempt's part. */
  private attemptStart = 0;
  /** Every line heard this visit -> when it last was. */
  private readonly heardAt = new Map<string, number>();
  private clock = 0;
  /** Line -> how many times an undo took it back in this attempt. */
  private readonly undone = new Map<string, number>();
  /** Lines taken back and not said again since. */
  private readonly owed = new Set<string>();
  /** What the undo in progress took back, for the room's `restorePresentation`. */
  private readonly justTaken = new Set<string>();
  /** The line being said, '' for none. */
  speaking = '';

  started(name: string): void {
    this.speaking = name;
    this.owed.delete(name);
  }
  finished(): void {
    if (this.speaking === '') return;
    this.log.push(this.speaking);
    this.heardAt.set(this.speaking, ++this.clock);
    this.speaking = '';
  }
  /** The line being said was cut off (a death), so it was not heard. */
  cut(): void {
    this.speaking = '';
  }

  mark(): number {
    return this.log.length;
  }
  beginUndo(): void {
    this.justTaken.clear();
  }
  /** Undo back to a point banked at `mark`. */
  takeBack(mark: number): void {
    for (const name of this.log.splice(mark)) {
      this.undone.set(name, (this.undone.get(name) ?? 0) + 1);
      this.owed.add(name);
      this.justTaken.add(name);
    }
    this.attemptStart = Math.min(this.attemptStart, mark);
  }

  /** A death's restart: `pokus` counts the new attempt, so nothing is taken back in it yet. */
  newAttempt(): void {
    this.attemptStart = this.log.length;
    this.undone.clear();
    this.owed.clear();
  }
  reset(): void {
    this.log = [];
    this.attemptStart = this.clock = 0;
    this.heardAt.clear();
    this.undone.clear();
    this.owed.clear();
    this.justTaken.clear();
    this.speaking = '';
  }

  heard(name: string): boolean {
    return this.heardAt.has(name);
  }
  takenBack(name: string): number {
    return this.undone.get(name) ?? 0;
  }
  /** Said in this attempt, taken back or not: for a conversation `init` queues again. */
  timesSaid(name: string): number {
    let n = this.takenBack(name);
    for (let i = this.attemptStart; i < this.log.length; i++) if (this.log[i] === name) n++;
    return n;
  }
  /** Treat a line as taken back, for a conversation the rebuild itself repeats. */
  owe(name: string): void {
    if (this.heard(name)) this.owed.add(name);
  }
  isOwed(name: string): boolean {
    return this.owed.has(name);
  }
  wasJustTaken(name: string): boolean {
    return this.justTaken.has(name);
  }
  lastHeard(name: string): number {
    return this.heardAt.get(name) ?? 0;
  }
}

/** The visit's log. There is one room at a time; the script an undo builds continues it. */
export const heardLines = new HeardLines();

/**
 * `pokus` for one conversation: the attempt, plus each time an undo took the conversation
 * back. Name one line per version, the last one that version always says, so a conversation
 * the undo cut short is not counted and comes again in full.
 */
export function attemptFor(s: Script, ...lastLines: string[]): number {
  return lastLines.reduce((n, name) => n + s.heard.takenBack(name), s.pokus);
}

/**
 * A draw between versions: `lines[i]` is the line outcome `i` is known by, '' for silence.
 * After an undo took one of them back, an outcome not heard yet is preferred; once all have
 * been heard, any but the latest.
 */
export function pick(s: Script, lines: readonly string[], draw: () => number = () => s.random(lines.length)): number {
  const drawn = draw();
  const h = s.heard;
  if (!lines.some((name) => h.isOwed(name))) return drawn;
  const all = lines.map((_, i) => i);
  let from = all.filter((i) => lines[i] !== '' && !h.heard(lines[i]!));
  if (from.length === 0) {
    const latest = lines.reduce((a, b) => (h.lastHeard(b) > h.lastHeard(a) ? b : a));
    from = all.filter((i) => lines[i] !== latest);
  }
  return from.length === 0 || from.includes(drawn) ? drawn : from[s.random(from.length)]!;
}

/** `pick` for numbered recordings: `prefix` + a digit, `n` of them counting from `first`. */
export function version(s: Script, prefix: string, n: number, first = 0): string {
  const lines = Array.from({ length: n }, (_, i) => prefix + String(first + i));
  return lines[pick(s, lines)]!;
}

/**
 * For a room that keeps its once-a-visit conversations through an undo: may this one come
 * again? Yes if the undo took it back, it was over, and one of its versions is still unheard.
 * `versions` are the lines that tell its versions apart, `rest` the ones that follow them: a
 * conversation still being said is carried on instead.
 */
export function mayReturn(s: Script, previous: Script, versions: readonly string[], rest: readonly string[] = []): boolean {
  const h = s.heard;
  return (
    versions.some((name) => h.wasJustTaken(name)) &&
    versions.some((name) => !h.heard(name)) &&
    !previous.isSaying([...versions, ...rest])
  );
}
