/**
 * What one visit to a room amounted to: how long it was played, how many moves went into
 * it, and how it ended. Pure — it watches the engine once a tick and never touches it.
 *
 * The game already keeps a play clock (`persist.ts`) and a move record (`srecord`), and
 * neither answers this. The clock is the original's wall clock, which runs on behind a
 * hidden tab; the record is emptied by a restart, shortened by an undo and refilled by a
 * load. So time here is counted in game ticks, which stop when the game is not running, and
 * moves in `StepEngine.presses`, which only a live move increments.
 */

/** The part of `StepEngine` a visit reads. */
export interface VisitEngine {
  readonly presses: number;
  readonly won: boolean;
  readonly srecord: string;
}

export interface VisitReport {
  /** 1-based room number. */
  room: number;
  /** Seconds played, less any stretch longer than `IDLE_SECONDS` with nothing done. */
  seconds: number;
  /** Every move made, including ones undone or thrown away by a restart. */
  moves: number;
  undos: number;
  restarts: number;
  deaths: number;
  solved: boolean;
  /** Length of the winning solution, or null when the room was not solved. */
  solution: number | null;
  /** Had the player not solved this room before the visit? */
  first: boolean;
  /** How many rooms the player had solved when the visit began. */
  progress: number;
  /** False in a snapshot of a visit still going on, which a later report replaces. */
  ended: boolean;
}

export type VisitCounter = 'undos' | 'restarts' | 'deaths';

/** Thinking time is playing time, but a game left open is not. */
export const IDLE_SECONDS = 300;
/** A visit shorter than this with nothing done in it is a mis-tap, not a visit. */
const MIN_SECONDS = 5;

export class RoomVisit {
  private engine: VisitEngine | null = null;
  private seen = 0;
  private playedMs = 0;
  private idleMs = 0;
  private wasAuto = false;
  private played = false;
  private replay = false;
  private moves = 0;
  private solution: number | null = null;
  private readonly counts: Record<VisitCounter, number> = { undos: 0, restarts: 0, deaths: 0 };

  /**
   * `stale` is the engine of the room being left: it stays current until the new room has
   * loaded, and its win must not be read as this room's.
   */
  constructor(
    private readonly room: number,
    private readonly first: boolean,
    private readonly progress: number,
    private readonly stale: VisitEngine | null,
    private readonly lengthOf: (record: string) => number,
  ) {}

  /**
   * One game tick of `ms`. `demo` is the tutorial demonstration, whose moves are not the player's;
   * `replay` is a recorded solution playing, which makes the whole visit not a player's.
   */
  tick(ms: number, engine: VisitEngine | null, demo: boolean, replay: boolean): void {
    if (!engine || engine === this.stale) return;
    if (replay) this.replay = true;
    this.countMoves(engine, demo || this.wasAuto);
    this.wasAuto = demo;
    if (engine.won && this.solution === null) this.solution = this.lengthOf(engine.srecord);
    if (this.idleMs < IDLE_SECONDS * 1000) this.playedMs += ms;
    this.idleMs += ms;
  }

  note(what: VisitCounter): void {
    this.counts[what]++;
    this.acted();
  }

  report(ended: boolean): VisitReport | null {
    // A move made since the last tick, on an engine nobody will tick again.
    if (this.engine) this.countMoves(this.engine, this.wasAuto);
    const seconds = Math.round(this.playedMs / 1000);
    if (this.replay || this.playedMs === 0 || (!this.played && seconds < MIN_SECONDS)) return null;
    return {
      room: this.room,
      seconds,
      moves: this.moves,
      ...this.counts,
      solved: this.solution !== null,
      solution: this.solution,
      first: this.first,
      progress: this.progress,
      ended,
    };
  }

  private acted(): void {
    this.played = true;
    this.idleMs = 0;
  }

  /** Every room build (a restart, an undo, a load) makes a new engine, counting from 0. */
  private countMoves(engine: VisitEngine, auto: boolean): void {
    let made = 0;
    if (this.engine && this.engine !== engine) {
      made += this.engine.presses - this.seen;
      this.seen = 0;
    }
    made += engine.presses - this.seen;
    this.engine = engine;
    this.seen = engine.presses;
    if (made === 0 || auto) return;
    this.moves += made;
    this.acted();
  }
}
