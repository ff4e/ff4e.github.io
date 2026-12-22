/**
 * What a room says when an undo brings a conversation back: its next version, as a restart
 * would, and never at the price of one the player has not heard. Real room data, real script,
 * real undo path (`undoRoomHarness.ts`); see `src/core/heardLines.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as game from '../src/app/gameState.js';
import { restartRoom } from '../src/app/movement.js';
import { attemptFor, heardLines, pick } from '../src/core/heardLines.js';
import type { Script } from '../src/core/script.js';
import { roomHarness } from './undoRoomHarness.js';
import { restoreRandom, seedRandom } from './rng.js';

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));

type Harness = ReturnType<typeof roomHarness>;
const said = (h: Harness, name: string): number => h.mix.started.filter((x) => x.name === name).length;
/** Play the solution until `name` starts. */
const playTo = (h: Harness, name: string, moves = 400): void => {
  const before = said(h, name);
  for (let i = 0; i < moves && said(h, name) === before; i++) {
    h.play();
    for (let t = 0; t < 60 && said(h, name) === before; t++) h.tick(); // the elk's aside is a 3 % roll each tick
  }
  expect(said(h, name), name).toBe(before + 1);
};
/** Play on, up to 80 moves, stopping short of the room's exit. */
const playOn = (h: Harness): void => {
  for (let i = 0; i < 80 && game.engine!.srecord.length < 290; i++) {
    h.play();
    h.ticks(60);
  }
};
/** Take moves back until the undo reaches past `name`. */
const undoPast = (h: Harness, name: string): void => {
  const before = heardLines.takenBack(name);
  for (let i = 0; i < 60 && heardLines.takenBack(name) === before; i++) h.undo();
  expect(heardLines.takenBack(name), name).toBe(before + 1);
};

beforeEach(() => seedRandom('undo-repeats'));
afterEach(() => restoreRandom());

describe("DEUTSCHE's elk", () => {
  it('says "Ja ruskij los" when an undo takes the first aside back, and then has nothing new', () => {
    for (let seed = 1; seed <= 6; seed++) {
      seedRandom(`undo-repeats elk ${seed}`);
      const h = roomHarness('DEUTSCHE', () => 25);
      playTo(h, 'deu-l-pozalsta');
      h.until(() => h.s().noDialog());
      undoPast(h, 'deu-l-pozalsta');
      playTo(h, 'deu-l-los');
      h.until(() => h.s().noDialog());
      undoPast(h, 'deu-l-los');
      playOn(h);
      expect([said(h, 'deu-l-pozalsta'), said(h, 'deu-l-los')], `seed ${seed}`).toEqual([1, 1]);
    }
  });

  it('is carried on, not said again, when the undo catches it unfinished', () => {
    const h = roomHarness('DEUTSCHE', () => 25);
    playTo(h, 'deu-l-pozalsta');
    h.until(() => heardLines.heard('deu-l-pozalsta'));
    expect(h.s().isSaying(['deu-p-schnell'])).toBe(true);
    undoPast(h, 'deu-l-pozalsta');
    playOn(h);
    expect([said(h, 'deu-v-radsi'), said(h, 'deu-l-los')]).toEqual([1, 0]);
  });
});

it('a random line comes back in its other version (NOGROUND)', () => {
  for (let seed = 1; seed <= 8; seed++) {
    seedRandom(`undo-repeats ${seed}`);
    const h = roomHarness('NOGROUND', () => 25);
    const smet = (): string[] => h.mix.started.map((x) => x.name).filter((n) => n.startsWith('nog-v-smetiste'));
    h.play();
    h.until(() => smet().length === 1);
    h.until(() => h.s().noDialog());
    h.play();
    h.undo();
    h.undo();
    h.until(() => smet().length === 2);
    expect(smet()[1], `seed ${seed}`).not.toBe(smet()[0]);
  }
});

describe('the attempt number', () => {
  const script = (pokus: number): Script => ({ pokus, heard: heardLines, random: () => 0 }) as unknown as Script;
  const say = (name: string): void => {
    heardLines.started(name);
    heardLines.finished();
  };
  beforeEach(() => heardLines.reset());

  it('rises only for the conversation taken back, and starts over with a death’s restart', () => {
    const start = heardLines.mark();
    say('a');
    heardLines.started('b');
    heardLines.cut();
    heardLines.takeBack(start);
    expect([attemptFor(script(1), 'a'), attemptFor(script(1), 'b')]).toEqual([2, 1]);
    heardLines.newAttempt();
    expect(attemptFor(script(2), 'a')).toBe(2);
  });

  it('leaves the draw alone until an undo takes one of its lines back', () => {
    const draw = vi.fn(() => 0);
    say('a');
    expect(pick(script(1), ['a', 'b', ''], draw)).toBe(0);
    expect(draw).toHaveBeenCalledTimes(1);
    heardLines.takeBack(0);
    expect(pick(script(1), ['a', 'b', ''], draw)).toBe(1);
  });

  it('never makes ZAVAL talk about restarts the player did not make', () => {
    const h = roomHarness('ZAVAL', () => 25);
    h.play();
    const start = heardLines.mark();
    const names = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const from = h.mix.started.length;
      h.until(() => h.mix.started.length > from);
      h.until(() => h.s().noDialog());
      for (const x of h.mix.started.slice(from)) names.add(x.name);
      heardLines.takeBack(start);
    }
    expect([...names]).toEqual(expect.arrayContaining(['zav-v-zaval', 'zav-m-kameny', 'zav-m-hrac']));
    expect(names).not.toContain('zav-v-restart');
  });
});

it('KORALY opens the attempt after the octopus played with its own line, as in 1998', () => {
  const h = roomHarness('KORALY', () => 25);
  for (let i = 0; i < 400 && h.s().roompole[0] === 0; i++) h.play();
  expect(h.s().roompole[0]).toBe(1000);
  restartRoom();
  h.s().pokus = game.pokus;
  h.until(() => said(h, 'kor-m-pokud') === 1, 2000);
});
