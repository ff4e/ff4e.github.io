/**
 * Which conversations does an undo make a room say again? A scan, not a gate: it runs only
 * with `FF_UNDO_REPEAT_SCAN` set (`1` for every room with a solution, or a comma list of
 * room names), e.g.
 *
 *     FF_UNDO_REPEAT_SCAN=1 npx vitest run test/undo-repeat-scan.test.ts
 *
 * It plays each room's recorded solution through the real undo path
 * (`undoRoomHarness.ts`). After every move it lets the room talk itself out, and when the
 * move started lines it undoes the move and plays it again, so every trigger the solution
 * reaches gets the chance to fire a second time. Every opener said again because the undo
 * took it back (`undoRepeats.ts`, observed with no decisions applied) is recorded with the
 * lines of its conversation and how often it came.
 *
 * The result feeds the lines studio (`npm run studio:lines`): it is written to
 * `out/undo-repeat-scan/scan.json` and merged, room by room, into the committed
 * `tools/lines-studio/scan.json`. It cannot see a conversation the solution never reaches,
 * nor one whose trigger an undo-and-replay of a single move does not fire again. Each
 * conversation also carries where in the code it was queued from and what it followed
 * (`conversationOrigins.ts`), the evidence for a grouping the one-tick rule got wrong,
 * and how often a play-through without undo says it (`plainPlays`): a conversation the room
 * says again and again anyway (LODE's game of battleships, an ouch, idle chatter) is
 * "heard again" after an undo only because its lines recur, not because the undo rewound it.
 *
 * Options: `FF_TEST_SEED`, `FF_UNDO_REPEAT_SCAN_WAIT` (most ticks to let the room talk
 * after a move, default 1500), `FF_UNDO_REPEAT_SCAN_SKIP` (rooms to leave out) and
 * `FF_UNDO_REPEAT_SCAN_DECIDED=1`, which keeps the decisions in `src/data/undoRepeats.json`
 * so that they are applied, and writes `out/undo-repeat-scan/decided.json` only: a room
 * that a decision strands stops short of the end of its solution (`stoppedAt`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { undoMove } from '../src/app/undo.js';
import { setUndoRepeatDecisions, setUndoRepeatObserver, type UndoRepeatEvent } from '../src/core/undoRepeats.js';
import { decodeMoves } from '../src/core/solutionMoves.js';
import { ROOMS } from '../src/data/roomTable.js';
import { roomScript } from '../src/rooms/index.js';
import { recordOrigins, type Origins } from './conversationOrigins.js';
import { roomHarness } from './undoRoomHarness.js';
import { seedRandom } from './rng.js';

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));

const SCAN = process.env.FF_UNDO_REPEAT_SCAN ?? '';
const WAIT = Number(process.env.FF_UNDO_REPEAT_SCAN_WAIT ?? 1500);
const SKIP = new Set((process.env.FF_UNDO_REPEAT_SCAN_SKIP ?? '').split(',').filter(Boolean));
const SEED = process.env.FF_TEST_SEED ?? '1';
const OUT = join(process.cwd(), 'out', 'undo-repeat-scan');
const STUDIO = join(process.cwd(), 'tools', 'lines-studio', 'scan.json');
/** Keep the decisions in `src/data/undoRepeats.json` instead of clearing them: checks that the
 *  rooms still get through their solutions with them, and writes only to `out/`. */
const DECIDED = process.env.FF_UNDO_REPEAT_SCAN_DECIDED === '1';

interface Conversation {
  opener: string;
  lines: { name: string; prior: number }[];
  /** Undo repeats heard over the scan. */
  repeats: number;
  /** Where it was queued from, and what it followed (`conversationOrigins.ts`). */
  origins?: Origins;
  /** Times the room started it in a play-through of the same solution without any undo.
   *  More than one: it recurs by design, and an undo repeat of it is not really a repeat. */
  plainPlays?: number;
  /** Every opener the same trigger (the code line queuing the opener) produced, in either
   *  play-through: the variants of one conversation, such as DIRY's five announcements. */
  variants?: string[];
}
interface RoomResult {
  num: number;
  moves: number;
  /** Moves played before the scan stopped, if a replay went out of step. */
  stoppedAt?: number;
  error?: string;
  conversations: Conversation[];
}

const rooms = ROOMS.map((r, i) => ({ jmeno: r.jmeno, num: i + 1 })).filter(
  ({ jmeno }) => roomScript(jmeno)?.solution && !SKIP.has(jmeno) && (SCAN === '1' || SCAN.split(',').includes(jmeno)),
);
const results: Record<string, RoomResult> = {};

/**
 * Play the room's solution, letting it talk itself out after every move. With `undo`, each
 * move that started lines is undone and played again, and the conversations that come
 * again because of it are collected.
 */
function playRoom(jmeno: string, undo: boolean) {
  const found = new Map<string, Conversation>();
  if (!DECIDED) setUndoRepeatDecisions({});
  setUndoRepeatObserver((e: UndoRepeatEvent) => {
    const c = found.get(e.opener) ?? { opener: e.opener, lines: e.lines, repeats: 0 };
    c.repeats++;
    if (e.lines.length > c.lines.length) c.lines = e.lines;
    found.set(e.opener, c);
  });
  let clock = (): number => 0;
  const origins = recordOrigins(() => clock());
  const h = roomHarness(jmeno);
  clock = () => h.mix.now;
  const moves = decodeMoves(roomScript(jmeno)!.solution!).length;
  const talkOut = (): void => {
    for (let i = 0; i < WAIT && h.s().isDialog(); i++) h.tick();
  };
  let m = 0;
  let error: string | undefined;
  let seen = new Map<string, Origins>();
  try {
    for (; m < moves; m++) {
      const before = h.s().heardCount();
      h.play();
      talkOut();
      if (!undo || h.s().heardCount() === before) continue;
      if (!undoMove()) continue;
      h.back();
      h.play();
      talkOut();
    }
  } catch (e) {
    // The last move leaves the room, so it banks no point: that is the end, not a stop.
    // Elsewhere the harness has lost step with the recording (timing-driven rooms such as
    // the lifts), and the rest of the room goes unscanned.
    if (m < moves - 1) error = (e as Error).message.split('\n')[0]!;
  } finally {
    setUndoRepeatObserver(null);
    seen = origins.stop();
  }
  return { found, seen, moves, stoppedAt: error === undefined ? undefined : m, error };
}

function scanRoom(jmeno: string, num: number): RoomResult {
  // A conversation the room says more than once without any undo (a game's moves, an
  // ouch, idle chatter) recurs by design: an undo that "takes it back" only reorders it.
  seedRandom(`${SEED}:${jmeno}:plain`);
  const plain = playRoom(jmeno, false).seen;
  seedRandom(`${SEED}:${jmeno}`);
  const run = playRoom(jmeno, true);
  const result: RoomResult = { num, moves: run.moves, conversations: [] };
  if (run.stoppedAt !== undefined) {
    result.stoppedAt = run.stoppedAt;
    result.error = run.error!;
  }
  // Per trigger, not per opener: DIRY's announcement picks one of five openers each time,
  // so no single opener recurs although the announcement does.
  const bySite = new Map<string, { plays: number; openers: Set<string> }>();
  for (const [pass, seen] of [['plain', plain], ['undo', run.seen]] as const) {
    for (const [opener, o] of seen) {
      if (!o.openerSite) continue;
      const t = bySite.get(o.openerSite) ?? { plays: 0, openers: new Set<string>() };
      if (pass === 'plain') t.plays += o.plays;
      t.openers.add(opener);
      bySite.set(o.openerSite, t);
    }
  }
  for (const c of run.found.values()) {
    const o = run.seen.get(c.opener);
    if (o) c.origins = o;
    const t = o?.openerSite ? bySite.get(o.openerSite) : undefined;
    c.plainPlays = Math.max(plain.get(c.opener)?.plays ?? 0, t?.plays ?? 0);
    if (t && t.openers.size > 1) c.variants = [...t.openers].sort();
    if (t && t.openers.size > 1 && c.origins) c.origins.varies = true;
  }
  result.conversations = [...run.found.values()].sort((a, b) => b.repeats - a.repeats || a.opener.localeCompare(b.opener));
  return result;
}

describe.runIf(SCAN !== '')('undo-repeat scan', () => {
  for (const { jmeno, num } of rooms) {
    it(jmeno, { timeout: 30 * 60_000 }, () => {
      results[jmeno] = scanRoom(jmeno, num);
      expect(results[jmeno]).toBeDefined();
    });
  }

  it('writes the scan', () => {
    mkdirSync(OUT, { recursive: true });
    if (DECIDED) {
      writeFileSync(join(OUT, 'decided.json'), JSON.stringify({ seed: SEED, wait: WAIT, rooms: results }, null, 1) + '\n');
      return;
    }
    writeFileSync(join(OUT, 'scan.json'), JSON.stringify({ seed: SEED, wait: WAIT, rooms: results }, null, 1) + '\n');
    const prev = existsSync(STUDIO) ? JSON.parse(readFileSync(STUDIO, 'utf8')) : { rooms: {} };
    const merged = { seed: SEED, wait: WAIT, rooms: { ...prev.rooms, ...results } };
    const sorted = Object.fromEntries(Object.entries(merged.rooms).sort(([, a], [, b]) => (a as RoomResult).num - (b as RoomResult).num));
    writeFileSync(STUDIO, JSON.stringify({ ...merged, rooms: sorted }, null, 1) + '\n');
    for (const [jmeno, r] of Object.entries(results)) console.log(`${jmeno}: ${r.conversations.length} conversations${r.stoppedAt !== undefined ? ` (stopped at ${r.stoppedAt}/${r.moves})` : ''}`);
  });
});
