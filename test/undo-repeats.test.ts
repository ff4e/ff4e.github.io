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
import { setUndoRepeatDecisions } from '../src/core/undoRepeats.js';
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

describe('undo-repeat decisions (src/data/undoRepeats.json)', () => {
  afterEach(() => setUndoRepeatDecisions({}));

  /** A conversation as a trigger queues it: a line, a flag, a line. */
  const flag = { v: 0 };
  const converse = (h: Harness, opener = 'tst-m-a'): void => {
    flag.v = 0;
    const s = h.s();
    s.addm(0, opener);
    s.addset(() => (flag.v = 7), 7);
    s.addv(0, 'tst-v-b');
    h.until(() => s === h.s() && s.noDialog(), 400);
  };
  const quietRoom = (): ReturnType<typeof roomHarness> => {
    const h = roomHarness('DEUTSCHE', () => 5);
    h.until(() => {
      h.s().vars(0)[1] = 1;
      h.s().vars(0)[4] = 100000;
      return h.s().noDialog();
    }, 2000);
    h.play();
    return h;
  };
  /** Say the conversation, then `times` over: each time make a move, undo it — which takes
   *  the conversation back — and let the trigger fire again. */
  const repeatAfterUndo = (h: Harness, times: number): void => {
    converse(h);
    for (let i = 0; i < times; i++) {
      h.play();
      expect(undoMove()).toBe(true);
      h.back();
      expect(h.s().attemptFor('tst-m-a')).toBe(Math.min(1 + i + 1, 4));
      converse(h);
    }
  };

  it('replays a conversation with no entry, as before', () => {
    const h = quietRoom();
    repeatAfterUndo(h, 2);
    expect([said(h, 'tst-m-a'), said(h, 'tst-v-b')]).toEqual([3, 3]);
  });

  it('skip drops the lines but still runs the set entries', () => {
    setUndoRepeatDecisions({ 'tst-m-a': { mode: 'skip' } });
    const h = quietRoom();
    repeatAfterUndo(h, 2);
    expect([said(h, 'tst-m-a'), said(h, 'tst-v-b')]).toEqual([1, 1]);
    expect(flag.v).toBe(7);
  });

  it('once plays the first undo repeat only', () => {
    setUndoRepeatDecisions({ 'tst-m-a': { mode: 'once' } });
    const h = quietRoom();
    repeatAfterUndo(h, 3);
    expect([said(h, 'tst-m-a'), said(h, 'tst-v-b')]).toEqual([2, 2]);
  });

  it('backoff plays the 1st, 2nd and 4th undo repeat', () => {
    setUndoRepeatDecisions({ 'tst-m-a': { mode: 'backoff' } });
    const h = quietRoom();
    repeatAfterUndo(h, 5);
    expect(said(h, 'tst-m-a')).toBe(1 + 3);
  });

  it('alt says the chosen fish line in place of the conversation', () => {
    setUndoRepeatDecisions({ 'tst-m-a': { mode: 'alt', alt: ['tst-v-c'] } });
    const h = quietRoom();
    repeatAfterUndo(h, 1);
    expect([said(h, 'tst-m-a'), said(h, 'tst-v-b'), said(h, 'tst-v-c')]).toEqual([1, 1, 1]);
    expect(h.mix.started.find((x) => x.name === 'tst-v-c')!.prior).toBe(2);
    expect(flag.v).toBe(7);
  });

  it("counts an intro the rebuild's init queues again as an undo repeat (TRUHLA)", () => {
    // init picks one of two intros at random: each is its own conversation.
    const intro = ['tru-v-nasly', 'tru-v-vkupe'];
    const undos = (decide: boolean): number[] => {
      setUndoRepeatDecisions(decide ? { 'tru-v-nasly': { mode: 'skip' }, 'tru-v-vkupe': { mode: 'skip' } } : {});
      const h = roomHarness('TRUHLA');
      h.until(() => h.s().noDialog(), 2000);
      h.play(); // a point after the intro: undoing onto it takes no line back
      for (let i = 0; i < 4; i++) {
        h.play();
        expect(undoMove()).toBe(true);
        h.back();
        h.until(() => h.s().noDialog(), 2000);
      }
      return intro.map((l) => said(h, l));
    };
    expect(undos(false).reduce((a, b) => a + b)).toBe(5);
    expect(Math.max(...undos(true))).toBe(1);
  });

  it('replays a conversation an undo cut short in full, and decides only once it was heard to the end', () => {
    const intro = ['tru-v-nasly', 'tru-v-vkupe'];
    setUndoRepeatDecisions({ 'tru-v-nasly': { mode: 'skip' }, 'tru-v-vkupe': { mode: 'skip' } });
    const h = roomHarness('TRUHLA');
    const introSaid = (): number => intro.reduce((n, l) => n + said(h, l), 0);
    h.until(() => introSaid() === 1, 200);
    h.play();
    expect(h.s().isDialog()).toBe(true); // the intro is not over
    expect(undoMove()).toBe(true);
    h.back();
    h.until(() => h.s().noDialog(), 2000);
    expect(introSaid()).toBe(2);
    h.play();
    expect(undoMove()).toBe(true);
    h.back();
    h.until(() => h.s().noDialog(), 2000);
    expect(introSaid()).toBe(2);
  });

  it("applies a family's decision to each of its variants", () => {
    setUndoRepeatDecisions({ 'tst-m-a*': { mode: 'skip' } });
    const h = quietRoom();
    converse(h, 'tst-m-a2');
    h.play();
    expect(undoMove()).toBe(true);
    h.back();
    converse(h, 'tst-m-a2');
    expect([said(h, 'tst-m-a2'), said(h, 'tst-v-b')]).toEqual([1, 1]);
  });

  it('leaves a repeat without an undo alone', () => {
    setUndoRepeatDecisions({ 'tst-m-a': { mode: 'skip' } });
    const h = quietRoom();
    converse(h);
    converse(h);
    expect(said(h, 'tst-m-a')).toBe(2);
  });
});
