/**
 * An undo that takes lines back counts as a repeat for the trigger that said them
 * (`Script.takeBackHeard`, `Script.attemptFor`). The original's answer to hearing a trigger
 * again is its `pokus` rules, which only a restart reached; these cases check that an undo
 * reaches them too, per trigger, and that a line still being said through an undo is not
 * taken back. Real room data, real scripts, real undo path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as game from '../src/app/gameState.js';
import { undoMove } from '../src/app/undo.js';
import { roomHarness } from './undoRoomHarness.js';
import { restoreRandom, seedRandom } from './rng.js';

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));

beforeEach((ctx) => seedRandom(ctx.task.name));
afterEach(() => restoreRandom());

type Harness = ReturnType<typeof roomHarness>;

const said = (h: Harness, name: string): number => h.mix.started.filter((x) => x.name === name).length;

describe('DEUTSCHE elk aside', () => {
  // room (0): uvod 1, olosech 2, dalsihlaska 4
  const room = (h: Harness) => h.s().vars(0);
  const [R_LOOS, R_MALAR] = [3, 6];
  /** Keep the intro and the parrot/elk chatter out of the way: the aside needs no_dialog. */
  const quiet = (h: Harness): void => {
    room(h)[1] = 1;
    if (h.s().noDialog()) room(h)[4] = 100000;
  };
  /** Play the solution until the little fish swims up to the elk and the aside fires. */
  const toAside = (h: Harness): void => {
    for (let m = 0; m < 400 && room(h)[2] === 0; m++) {
      quiet(h);
      try {
        h.play();
      } catch {
        // a refused move banks no point; the recording moves on
      }
      for (let i = 0; i < 40 && room(h)[2] === 0; i++) {
        quiet(h);
        h.tick();
      }
    }
    expect(room(h)[2]).toBe(1);
  };

  it('plays the second attempt\'s "Ja ruskij los" when an undo lets the aside come again', () => {
    const h = roomHarness('DEUTSCHE', () => 25);
    toAside(h);
    h.until(() => h.s().noDialog() && said(h, 'deu-l-pozalsta') === 1, 400);
    expect(said(h, 'deu-l-los')).toBe(0);

    for (let i = 0; i < 6 && room(h)[2] === 1; i++) {
      expect(undoMove()).toBe(true);
      h.back();
    }
    expect(room(h)[2]).toBe(0);
    expect(h.s().attemptFor('deu-l-pozalsta')).toBe(2);

    // Swim back up to the elk, as the solution does.
    for (let m = 0; m < 6 && h.s().dist(R_MALAR, R_LOOS) > 2; m++) h.play();
    h.until(() => {
      quiet(h);
      return said(h, 'deu-l-los') === 1;
    }, 4000);
    expect(said(h, 'deu-l-pozalsta')).toBe(1);
  });

  it('does not let the aside fire again while an undo carries it', () => {
    const h = roomHarness('DEUTSCHE', () => 400);
    toAside(h);
    h.until(() => h.mix.on(101) === 'deu-l-pozalsta', 2000);
    h.play();
    expect(undoMove()).toBe(true);
    h.back();
    expect(h.mix.on(101)).toBe('deu-l-pozalsta');
    expect(room(h)[2]).toBe(1);
    expect(h.s().attemptFor('deu-l-pozalsta')).toBe(1);
    h.until(() => h.s().noDialog(), 2000);
    expect(said(h, 'deu-l-pozalsta')).toBe(1);
  });
});

describe('Script.takeBackHeard', () => {
  it('counts each line said after the point, and caps the attempt at pokus + 3', () => {
    const h = roomHarness('DEUTSCHE', () => 5);
    const prev = h.s();
    for (const line of ['a', 'b', 'a', 'a', 'a', 'a']) {
      prev.addd(0, line, 2);
      h.until(() => h.s().noDialog(), 50);
    }
    expect(prev.heardCount()).toBe(6);
    const next = game.activeScript!.s;
    next.takeBackHeard(prev, 1);
    expect(next.heardCount()).toBe(1);
    expect(next.attemptFor('b')).toBe(2);
    expect(next.attemptFor('a', 'b')).toBe(1 + 3); // 'a' taken back 4 times, capped
    expect(next.attemptFor('c')).toBe(1);
  });
});
