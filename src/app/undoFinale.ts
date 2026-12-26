/**
 * DELIBERATE DEVIATION (owner's decision): a finale after KUFRIK's demonstration that shows Undo,
 * which the 1998 game and so its recording (help.cap) do not have.
 *
 * It starts when the recording has been played in full and ends with every one of its moves taken
 * back, so the player gets the room exactly as the recording leaves it. It needs its five lines,
 * which only the English voice-over has; with Czech voices the demonstration ends as in 1998.
 *
 * The moves start from the cells the recording ends on. The little fish lifts an object and swims
 * down under it, the mistake help6 warned about. Unlike the recording, the finale waits for its
 * lines. If anything goes other than planned (a room the player left arranged differently), it
 * takes its moves back and stops.
 *
 * DOM-free: the native host runs it as it is.
 */
import { activeScript, engine, room } from './gameState.js';
import { restore, tryStep } from './movement.js';
import { Dir, type DirValue } from '../core/dir.js';
import { MLUVI_MALA, MLUVI_VELKA, type ScriptSnapshot } from '../core/script.js';
import type { Which } from '../core/record.js';

type Step =
  | { say: string; who: Which }
  | { wait: number } // logic ticks
  | 'said' // everything queued has been said
  | { move: Which; dir: DirValue }
  | 'crushed' // the last move must have killed the little fish
  | 'undo'; // one move

/** Between two moves, so that each can be followed. */
const MOVE_GAP = 3;
const UNDO_GAP = 4;
/** She lies crushed for a moment before the big fish speaks. */
const CRUSHED_PAUSE = 14;

const L = 'little', B = 'big';
/** Turning round is a step of its own here, as it is for Undo. */
const LEAD_UP: readonly (readonly [Which, DirValue])[] = [
  [L, Dir.left], [L, Dir.left], [B, Dir.right], [B, Dir.right], [B, Dir.down], [L, Dir.down],
  [B, Dir.down], [L, Dir.down], [L, Dir.left], [L, Dir.left], [L, Dir.left],
];

const STEPS: readonly Step[] = [
  'said', // help23 outlasts the recording
  { wait: 8 },
  { say: 'help24', who: B },
  ...LEAD_UP.flatMap(([move, dir]): Step[] => [{ move, dir }, { wait: MOVE_GAP }]),
  'said',
  { say: 'help25', who: L },
  'said',
  { move: L, dir: Dir.down },
  'crushed',
  { wait: CRUSHED_PAUSE },
  { say: 'help26', who: B },
  'said',
  'undo',
  { wait: 8 },
  { say: 'help27', who: L },
  'said',
  { say: 'help28', who: B },
  { wait: 14 },
  ...LEAD_UP.flatMap((): Step[] => ['undo', { wait: UNDO_GAP }]),
  'said',
];

/** Where the recording leaves the fish. */
const START = { little: { x: 17, y: 25 }, big: { x: 16, y: 26 } } as const;

interface Point { rec: string; snapshot: ScriptSnapshot | null; active: Which }
let run: { step: number; wait: number; start: Point; points: Point[]; crushed: boolean } | null = null;

export function resetUndoFinale(): void {
  run = null;
}

function canStart(): boolean {
  if (room!.anyFishDead) return false;
  const s = activeScript!.s;
  const at = (which: Which): boolean => {
    const it = room!.items[which === L ? room!.littleIdx : room!.bigIdx]!;
    return it.x === START[which].x && it.y === START[which].y;
  };
  return at(L) && at(B) && STEPS.every((st) => typeof st === 'string' || !('say' in st) || s.canSay(st.say));
}

/** The position now, as undo.ts banks one. */
const bank = (): Point => ({ rec: engine!.srecord, snapshot: activeScript!.s.snapshot(), active: engine!.active });

/** A line being said is carried over the rebuild: nobody stops talking. */
function backTo(point: Point): void {
  const previous = activeScript?.s;
  restore(point.rec, point.snapshot, true, false, false, [MLUVI_MALA, MLUVI_VELKA]);
  if (previous) activeScript?.s.adoptDialogue(previous);
  if (engine) engine.active = point.active;
}

/**
 * One idle tick after the recording's last entry. Returns false when there is no finale, or it is
 * over, and the demonstration should end.
 */
export function advanceUndoFinale(): boolean {
  if (!room || !engine || !activeScript) return false;
  if (!run) {
    if (!canStart()) return false;
    run = { step: 0, wait: 0, start: bank(), points: [], crushed: false };
  }
  if (run.wait > 0) {
    run.wait--;
    return true;
  }
  const s = activeScript.s;
  const abandon = (): boolean => {
    backTo(run!.start);
    return false;
  };
  const step = STEPS[run.step];
  if (step === undefined) return false;
  if (step === 'said') {
    if (!s.noDialog()) return true;
  } else if (step === 'crushed') {
    if (room.alive.little || !room.alive.big) return abandon();
    run.crushed = true;
  } else if (step === 'undo') {
    run.crushed = false;
    backTo(run.points.pop() ?? run.start);
  } else if ('wait' in step) {
    run.wait = step.wait - 1;
  } else if (room.anyFishDead && !run.crushed) {
    return abandon();
  } else if ('say' in step) {
    if (step.who === L) s.addm(0, step.say);
    else s.addv(0, step.say);
  } else {
    const before = bank();
    engine.active = step.move;
    const did = tryStep(step.move, step.dir);
    if (did === 'blocked' || did === 'busy') return abandon();
    run.points.push(before);
  }
  run.step++;
  return true;
}
