/**
 * Which queued lines a room has said this attempt, and how many times an undo has taken each
 * back — the bookkeeping behind `Script.attemptFor`.
 *
 * A port addition: the original has no undo. There a player hears a trigger again only by
 * restarting, so the room's own `pokus` rules (a shorter version, another variant, a line
 * skipped) are its answer to a repeat. An undo that takes the lines back and lets the
 * trigger fire again is the same repeat, but leaves `pokus` alone, so without this the
 * player hears the first attempt's version every time and never the others — DEUTSCHE's
 * elk says "Ja ruskij los" only on a second attempt. Counting per trigger, not per room,
 * keeps every line the player has not heard yet at its first-attempt version.
 */

/** How far an undo can move a trigger's attempt: it bounds what the count does to the
 *  `pokus` rules that also scale timing (KUCHYNE, RECYCLED, UTES). */
const MAX_EXTRA = 3;

export class HeardLines {
  /** Every queued line started, oldest first. An undo point records the length. */
  private said: string[] = [];
  private takenBack = new Map<string, number>();

  /** A queued line started. */
  add(name: string): void {
    this.said.push(name);
  }

  count(): number {
    return this.said.length;
  }

  /**
   * After an undo to a point banked when `at` lines had been said: count every line
   * `previous` said after it as taken back, except `carried` — the line the room goes on
   * saying through the rebuild, if one of them — and keep the rest as this attempt's history.
   */
  takeBack(previous: HeardLines, at: number, carried: string | null): void {
    const from = Math.min(at, previous.said.length);
    const after = previous.said.slice(from);
    const kept = carried === null ? -1 : after.lastIndexOf(carried);
    this.takenBack = new Map(previous.takenBack);
    after.forEach((name, i) => {
      if (i !== kept) this.takenBack.set(name, (this.takenBack.get(name) ?? 0) + 1);
    });
    this.said = previous.said.slice(0, from);
    if (kept >= 0) this.said.push(after[kept]!);
  }

  /** `pokus` plus the most times an undo has taken back one of `lines`, capped. */
  attemptFor(pokus: number, lines: readonly string[]): number {
    let n = 0;
    for (const l of lines) n = Math.max(n, this.takenBack.get(l) ?? 0);
    return pokus + Math.min(MAX_EXTRA, n);
  }
}
