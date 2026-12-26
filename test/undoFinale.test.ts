/**
 * The Undo finale after KUFRIK's demonstration: the real room, script and recording (help.cap)
 * through the real driver (`advanceShowmode`), once with the English voice-over's added lines and
 * once without.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as game from '../src/app/gameState.js';
import { advanceLoadmode } from '../src/app/movement.js';
import { advanceShowmode, endShowmode, initCutscene, startShowmode } from '../src/app/cutscenePlay.js';
import { parseHelpCap } from '../src/intro/helpCap.js';
import { gameDataDir } from './gameData.js';
import { roomHarness } from './undoRoomHarness.js';
import { restoreRandom, seedRandom } from './rng.js';

const recording = parseHelpCap(new Uint8Array(readFileSync(join(gameDataDir(), 'Intro', 'help.cap'))));

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false, roomLoadSeq: 0 }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false, cancelSolve: vi.fn() }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));
vi.mock('../src/app/audioEngine.js', () => ({ audio: {} }));
vi.mock('../src/app/playerSettings.js', () => ({ subLang: () => 'en', subsOn: () => true }));
vi.mock('../src/app/roomLoad.js', () => ({ roomVoicesReady: Promise.resolve() }));
vi.mock('../src/app/roomPreload.js', () => ({ showmodeRecording: () => recording, preloadCutscene: vi.fn() }));
vi.mock('../src/app/stageGeometry.js', () => ({ DEFAULT_LINE_TICKS: 12, LOGIC_SEC: 0.08 }));

const FINALE = ['help24', 'help25', 'help26', 'help27', 'help28'];

const position = () => ({
  items: game.room!.items.map((it) => [it.x, it.y]),
  facing: { ...game.room!.facingRight },
  alive: { ...game.room!.alive },
  active: game.engine!.active,
  record: game.engine!.srecord,
  vars: game.activeScript!.s.snapshot().vars,
});

/** Play the room up to the tutorial spot, then the whole demonstration. `tamper` runs as the finale begins. */
function demonstration(lines: readonly string[], tamper?: () => void) {
  seedRandom('undo-finale');
  const h = roomHarness('KUFRIK', () => 30, (name) => lines.includes(name));
  initCutscene({
    buildRoom: (carryPole) => {
      h.buildRoom(carryPole);
      game.activeScript!.s.showmode = game.showmode !== null;
    },
    hracNespi: () => {}, selectFish: (w) => { game.engine!.active = w; },
    swapActive: () => { game.engine!.active = game.engine!.active === 'little' ? 'big' : 'little'; },
    disposeAiKufr: () => {},
  });
  const at = (idx: number, x: number, y: number): boolean => {
    const it = game.room!.items[idx]!;
    return it.x === x && it.y === y;
  };
  while (!(at(game.room!.littleIdx, 25, 23) && at(game.room!.bigIdx, 27, 21))) h.play();
  startShowmode();
  const crushedDuring = new Set<string>();
  let aliveAfterUndo = false;
  for (let i = 0; i < 20000 && game.showmode; i++) {
    if (game.loadmode) {
      advanceLoadmode();
      if (!game.loadmode) game.activeScript!.s.showmode = true;
      continue;
    }
    const room = game.room!, engine = game.engine!;
    if (room.anyFishDead) {
      room.tickRozpad();
      if (room.clearErodedSkeletons() && engine.phase === 'idle') {
        if (room.padani()) engine.phase = 'fall';
        else room.clearAllDirs();
      }
    }
    h.tick();
    const last = h.mix.started.filter((v) => v.name.startsWith('help')).at(-1)?.name ?? '';
    if (last === FINALE[0] && tamper) {
      tamper();
      tamper = undefined;
    }
    if (FINALE.includes(last)) {
      if (!game.room!.alive.little) crushedDuring.add(last);
      else if (last === 'help27') aliveAfterUndo = true;
    }
    if (game.engine!.phase === 'idle' && !game.loadmode && game.showmode) advanceShowmode();
  }
  expect(game.showmode).toBeNull();
  const said = h.mix.started.map((v) => v.name).filter((n) => n.startsWith('help'));
  return { h, said, crushedDuring, aliveAfterUndo, end: position() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  endShowmode();
  vi.useRealTimers();
  restoreRandom();
});

describe("KUFRIK's Undo finale", () => {
  it('ends the demonstration as in 1998 without its lines, even if only one is missing', () => {
    expect(demonstration([]).said.at(-1)).toBe('help23');
    expect(demonstration(FINALE.slice(0, 4)).said.at(-1)).toBe('help23');
  });

  it('crushes the little fish, takes it back, and hands the room over exactly as the recording leaves it', () => {
    const plain = demonstration([]);
    const run = demonstration(FINALE);
    expect(run.said.slice(-6)).toEqual(['help23', ...FINALE]);
    expect([...run.crushedDuring]).toEqual(['help25', 'help26']);
    expect(run.aliveAfterUndo).toBe(true);
    expect(run.end).toEqual(plain.end);
    // help28 is still being said while its moves are taken back: said once, and not cut.
    expect(run.said.filter((n) => n === 'help28')).toHaveLength(1);
  });

  it('takes its moves back and stops when the room is not as the recording leaves it', () => {
    const plain = demonstration([]);
    const run = demonstration(FINALE, () => game.room!.killFish('big'));
    expect(run.said.at(-1)).toBe('help24');
    expect(run.end.record).toBe(plain.end.record);
    expect(run.end.alive).toEqual({ little: true, big: true });
  });
});
