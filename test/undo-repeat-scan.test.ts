/**
 * How often does an undo bring each conversation back? A scan, not a gate: it runs only with
 * `FF_REPEAT_SCAN` set (`1` for every room with a solution, or a comma list of rooms):
 *
 *     FF_REPEAT_SCAN=1 npx vitest run test/undo-repeat-scan.test.ts
 *     node tools/lines-studio/scan-counts.mjs     # put the counts into the catalog
 *
 * It plays each room's solution with random undos (the last moves taken back and played
 * again, detours, deaths) and counts, for each conversation of the studio's catalog
 * (tools/lines-studio/catalog.json), how often an undo took it back, how often it then came
 * again, and how often it had nothing new to say, which is when a decision applies. It fails
 * on a conversation that came back and is in neither of the catalog's lists.
 *
 * `FF_REPEAT_SCAN_SEEDS` (default 12) is the number of runs per room. `FF_REPEAT_SCAN_MODE`
 * decides every conversation that way instead of playing it, to see that the rooms still
 * finish: `skip` is the one that could leave a room waiting for a line. Results go to
 * `out/undo-repeat-scan/`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as game from '../src/app/gameState.js';
import { undoMove } from '../src/app/undo.js';
import { heardLines } from '../src/core/heardLines.js';
import { Script, type DialogEntry } from '../src/core/script.js';
import { isSpoken, type Decision, type Mode } from '../src/core/undoDecisions.js';
import { decodeMoves } from '../src/core/solutionMoves.js';
import { ROOMS } from '../src/data/roomTable.js';
import { roomScript } from '../src/rooms/index.js';
import type { Catalog } from '../tools/lines-studio/catalog.js';
import { roomHarness } from './undoRoomHarness.js';
import { seedRandom } from './rng.js';

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));

const SCAN = process.env.FF_REPEAT_SCAN ?? '';
const SEEDS = Number(process.env.FF_REPEAT_SCAN_SEEDS ?? 12);
const MODE = (process.env.FF_REPEAT_SCAN_MODE || undefined) as Mode | undefined;
const OUT = join(process.cwd(), 'out', 'undo-repeat-scan');

const catalog = JSON.parse(readFileSync(new URL('../tools/lines-studio/catalog.json', import.meta.url), 'utf8')) as Catalog;

interface Count { undone: number; back: number; repeats: number }
let decisions: Decision[] = [];
let counts = new Map<string, Count>();
let unlisted = new Map<string, number>();
let known = new Set<string>();
const of = (opener: string): Count => {
  if (!counts.has(opener)) counts.set(opener, { undone: 0, back: 0, repeats: 0 });
  return counts.get(opener)!;
};

function instrument(): void {
  const log = (): string[] => (heardLines as unknown as { log: string[] }).log;
  const takeBack = heardLines.takeBack.bind(heardLines);
  heardLines.takeBack = (mark) => {
    const lost = new Set(log().slice(mark));
    for (const d of decisions) if (d.openers.some((o) => lost.has(o))) of(d.openers[0]!).undone++;
    takeBack(mark);
  };
  const broughtBack = heardLines.broughtBack.bind(heardLines);
  heardLines.broughtBack = (openers) => {
    const back = broughtBack(openers);
    if (back) of(openers[0]!).back++;
    return back;
  };
  const countRepeat = heardLines.countRepeat.bind(heardLines);
  heardLines.countRepeat = (id) => {
    of(id).repeats++;
    const n = countRepeat(id);
    return MODE ? n : 1; // `once` plays its first repeat: with it every one is, and nothing is decided
  };
  const review = Script.prototype.reviewRepeats;
  Script.prototype.reviewRepeats = function (this: Script): void {
    this.decisions = decisions;
    const { queue } = this as unknown as { queue: DialogEntry[] };
    const first = queue.find((e) => !e.reviewed && isSpoken(e.zvuk))?.zvuk;
    if (first && !known.has(first) && heardLines.isOwed(first)) unlisted.set(first, (unlisted.get(first) ?? 0) + 1);
    review.call(this);
    for (const e of queue) e.reviewed = true; // a room with nothing listed is not reviewed
  };
}

/** One run: the solution, with undos. `left` is what of it was not played when the run ended. */
function run(jmeno: string, seed: number): { won: boolean; undos: number; ticks: number; left: number } {
  seedRandom(`undo-repeat-scan ${jmeno} ${seed}`);
  heardLines.reset();
  const h = roomHarness(jmeno, () => 25);
  h.s().decisions = decisions;
  const rnd = Math.random;
  const steps = decodeMoves(roomScript(jmeno)!.solution!);
  const at = new Map<string, number>(); // record -> the solution's next move
  let ticks = 0;
  let undos = 0;
  let mi = 0;
  const over = () => game.engine!.won || game.room!.won;
  const dead = () => game.room!.anyFishDead;
  const wasDead = { little: false, big: false };
  const tick = () => {
    ticks++;
    const died: number[] = [];
    for (const [w, p] of [['little', 1], ['big', 2]] as const) {
      const d = !game.room!.alive[w] && !game.room!.venku[w];
      if (d && !wasDead[w]) died.push(p);
      wasDead[w] = d;
    }
    if (died.length) h.s().fishDied(died); // the host's part, which the harness leaves out
    h.tick();
  };
  const wait = (n: number) => {
    for (let i = 0; i < n && !over(); i++) tick();
  };
  const settle = () => {
    for (let i = 0, still = 0; i < 1500 && still < 2 && !over(); i++) {
      still = game.engine!.phase === 'idle' ? still + 1 : 0;
      if (still < 2) tick();
    }
  };
  const press = (which: 'little' | 'big', dir: number) => {
    for (let i = 0; i < 1500 && !over() && !dead(); i++) {
      const e = game.engine!;
      if (e.phase === 'idle') {
        e.active = which;
        game.room!.hracNespi();
        const r = e.press(which, dir);
        if (r === 'blocked') return tick();
        if (r !== 'busy') return settle();
      }
      tick();
    }
  };
  const undo = (): boolean => {
    settle();
    if (!undoMove()) return false;
    undos++;
    wasDead.little = wasDead.big = false;
    return true;
  };
  const pause = () => {
    const w = rnd();
    wait(w < 0.4 ? 0 : w < 0.8 ? Math.floor(rnd() * 60) : 100 + Math.floor(rnd() * 250));
  };
  settle();
  wait(3);
  at.set(game.engine!.srecord, 0);
  const limit = jmeno === 'LODE' ? 2500 : 60_000; // LODE's match never ends
  for (let guard = 0; mi < steps.length && !over() && guard < steps.length * 3 + 200 && ticks < limit; guard++) {
    if (!dead()) {
      press(steps[mi]!.which, steps[mi]!.dir);
      at.set(game.engine!.srecord, ++mi);
      if (seed % 2 === 1) {
        const r = rnd();
        wait(r < 0.03 && jmeno !== 'LODE' ? 600 + Math.floor(rnd() * 900) : r < 0.3 ? 30 + Math.floor(rnd() * 90) : 0);
      }
      if (rnd() >= Math.min(0.35, 60 / steps.length + 0.08)) continue;
      if (rnd() < 0.5) {
        pause();
        for (let k = 1 + Math.floor(rnd() * 4); k > 0 && undo(); k--);
      } else {
        const here = game.engine!.srecord;
        for (let k = 1 + Math.floor(rnd() * 6); k > 0 && !dead(); k--) press(rnd() < 0.5 ? 'little' : 'big', 1 + Math.floor(rnd() * 4));
        pause();
        if (dead()) wait(60);
        for (let i = 0; i < 40 && game.engine!.srecord !== here && !over() && undo(); i++);
      }
      pause();
    } else if (!undo()) break;
    // Back on the solution's own path: a detour the undo did not clear goes on being undone.
    for (let i = 0; i < 40 && !at.has(game.engine!.srecord) && !over() && undo(); i++);
    const back = at.get(game.engine!.srecord);
    if (back === undefined) break;
    mi = back;
  }
  wait(300);
  return { won: over(), undos, ticks, left: steps.length - mi };
}

const wanted = SCAN === '1' ? null : new Set(SCAN.split(',').map((x) => x.trim().toUpperCase()));
const rooms = ROOMS.map((r) => r.jmeno).filter((j) => roomScript(j)?.solution && (!wanted || wanted.has(j)));

describe.skipIf(!SCAN)('undo repeat scan', () => {
  if (SCAN) instrument();
  for (const jmeno of rooms) {
    it(jmeno, () => {
      const convs = catalog.rooms[jmeno] ?? [];
      decisions = convs.map((c) => ({ mode: MODE ?? 'once', openers: c.openers, lines: c.lines }));
      known = new Set([...convs.flatMap((c) => c.openers), ...(catalog.ownClock[jmeno] ?? [])]);
      counts = new Map();
      unlisted = new Map();
      const runs = Array.from({ length: SEEDS }, (_, i) => run(jmeno, i + 1));
      mkdirSync(OUT, { recursive: true });
      writeFileSync(join(OUT, `${jmeno}${MODE ? `-${MODE}` : ''}.json`), JSON.stringify({ room: jmeno, runs, counts: Object.fromEntries(counts), unlisted: Object.fromEntries(unlisted) }, null, 1));
      console.log(`${jmeno}: won ${runs.filter((r) => r.won).length}/${SEEDS}, ${runs.reduce((n, r) => n + r.undos, 0)} undos, unlisted: ${[...unlisted.keys()].join(' ') || 'none'}`);
      expect([...unlisted.keys()]).toEqual([]);
    }, 3_600_000);
  }
});
