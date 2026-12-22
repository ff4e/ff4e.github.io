/**
 * What a decision from the repeats studio does to a conversation an undo brings back, and
 * what it must leave alone. See `src/core/undoDecisions.ts` and `tools/lines-studio/`.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heardLines } from '../src/core/heardLines.js';
import type { Room } from '../src/core/room.js';
import { Script } from '../src/core/script.js';
import type { Decision, Decisions, Mode } from '../src/core/undoDecisions.js';
import type { Catalog } from '../tools/lines-studio/catalog.js';
import { decide, problem } from '../tools/lines-studio/decisions.js';
import { fishLines, line } from '../tools/lines-studio/texts.js';
import { restoreRandom, seedRandom } from './rng.js';
import { roomHarness } from './undoRoomHarness.js';

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));
vi.mock('../src/data/undoRepeats.json', () => ({
  default: {
    TRUHLA: {
      'tru-v-nasly': {
        mode: 'skip',
        openers: ['tru-v-nasly', 'tru-v-vkupe'],
        lines: ['tru-v-nasly', 'tru-v-vkupe', 'tru-m-co', 'tru-v-gral', 'tru-v-poklad', 'tru-m-zrada', 'tru-m-oznamit', 'tru-v-stacit', 'tru-m-zpochybnit', 'tru-v-nejspis', 'tru-m-nejistota'],
      },
    },
  },
}));

/** A script whose lines last one tick, with one conversation decided: `a-m-open`, `a-v-reply`. */
function script(mode: Mode, alt?: string, alive = { little: true, big: true }) {
  const said: string[] = [];
  let count = 0;
  const room = { alive, venku: { little: false, big: false }, items: [{ anim: '' }] } as unknown as Room;
  const s = new Script(room, (name) => (said.push(name), 1));
  const d: Decision = { mode, openers: ['a-m-open'], lines: ['a-m-open', 'a-v-reply'], ...(alt === undefined ? {} : { alt }) };
  s.decisions = [d];
  const settle = (): string[] => {
    s.reviewRepeats();
    for (let i = 0; i < 100 && s.isDialog(); i++) s.dialogy(++count);
    expect(s.noDialog()).toBe(true);
    return said.splice(0);
  };
  /** Queue the conversation, let it finish, and return what was said. */
  const say = (...lines: string[]): string[] => {
    for (const l of lines.length > 0 ? lines : ['a-m-open', 'a-v-reply']) s.addm(2, l);
    return settle();
  };
  return { s, say, settle };
}
const undo = (): void => heardLines.takeBack(0);
const WHOLE = ['a-m-open', 'a-v-reply'];

beforeEach(() => {
  heardLines.reset();
  seedRandom('undo-decisions');
});
afterEach(() => restoreRandom());

describe('a decided conversation', () => {
  it('is skipped each time an undo brings it back, and plays when it comes by itself', () => {
    const { say } = script('skip');
    expect(say()).toEqual(WHOLE);
    expect(say()).toEqual(WHOLE);
    undo();
    expect(say()).toEqual([]);
    expect(say()).toEqual(WHOLE); // the room's own repeat, no undo in between
    undo();
    expect(say()).toEqual([]);
    undo();
    expect(say()).toEqual([]); // a skipped one is taken back like a said one
  });

  it('plays in full while any of its lines is unheard', () => {
    const { s, say } = script('skip');
    s.addm(0, 'a-m-open');
    s.reviewRepeats();
    s.dialogy(1);
    s.dialogy(2); // the opener is over, the undo comes before the reply
    expect(heardLines.heard('a-m-open')).toBe(true);
    s.clearDialog();
    undo();
    expect(say()).toEqual(['a-m-open', ...WHOLE]); // cut short, then whole
    undo();
    expect(say()).toEqual([]);
  });

  it('still sets, animates and ends its lines when skipped', () => {
    const { s, settle } = script('skip');
    const queue = (log: [string, number][]): void => {
      s.addset((v) => log.push(['before', v]), 7);
      s.addd(3, 'a-m-open', 101, (v) => log.push(['mouth', v]));
      s.addd(0, 'ANIMa5', 0);
      s.addm(2, 'a-v-reply');
      s.addset((v) => log.push(['after', v]), 8);
    };
    const first: [string, number][] = [];
    queue(first);
    expect(settle()).toEqual(WHOLE);
    s.item(0).anim = '';
    undo();
    const again: [string, number][] = [];
    queue(again);
    expect(settle()).toEqual([]);
    expect(first).toEqual([['before', 7], ['mouth', 101], ['mouth', 0], ['after', 8]]);
    expect(again).toEqual(first);
    expect(s.item(0).anim).toBe('a5');
  });

  it.each([
    ['once', [1, 0, 0, 0, 0, 0, 0, 0, 0]],
    ['backoff', [1, 1, 0, 1, 0, 0, 0, 1, 0]],
  ] as const)('%s plays the repeats it should, and starts over with a new attempt', (mode, plays) => {
    const { say } = script(mode);
    say();
    const repeat = (): number => {
      undo();
      return say().length / 2;
    };
    expect(plays.map(repeat)).toEqual(plays);
    heardLines.newAttempt();
    say();
    heardLines.takeBack(heardLines.mark() - 2);
    expect(say()).toEqual(WHOLE);
  });

  it.each([['p50', 0.5], ['p25', 0.25]] as const)('%s plays its share of the repeats', (mode, share) => {
    const { say } = script(mode);
    say();
    let played = 0;
    for (let i = 0; i < 1000; i++) {
      undo();
      if (say().length > 0) played++;
    }
    expect(Math.abs(played / 1000 - share)).toBeLessThan(0.05);
  });

  it('says the other line instead, unless its fish is dead', () => {
    const talk = script('alt', 'a-v-other');
    talk.say();
    undo();
    expect(talk.say()).toEqual(['a-v-other']);
    undo();
    expect(talk.say()).toEqual(['a-v-other']);
    heardLines.reset();
    const alone = script('alt', 'a-v-other', { little: true, big: false });
    alone.say();
    undo();
    expect(alone.say()).toEqual([]);
  });

  it('leaves another conversation of the same tick alone, before it or after it', () => {
    const { s, say } = script('skip');
    say();
    undo();
    expect(say(...WHOLE, 'b-m-open')).toEqual(['b-m-open']);
    undo();
    s.addm(0, 'c-m-host'); // queued by the host after the last review
    s.reviewRepeats();
    expect(say()).toEqual(['c-m-host']);
  });

  it('covers a line a room says at once', () => {
    const { s, settle } = script('skip');
    s.talkNow('a-m-open', 2);
    expect(settle()).toEqual(['a-m-open']);
    undo();
    s.talkNow('a-m-open', 2);
    expect(settle()).toEqual([]);
    s.talkNow('a-m-open', 2);
    expect(settle()).toEqual(['a-m-open']);
  });
});

it('reaches a room through the game’s own file: TRUHLA’s opening, which every undo queues again', () => {
  const h = roomHarness('TRUHLA', () => 2);
  const opening = (from: number): string[] => h.mix.started.slice(from).map((x) => x.name).filter((n) => /nasly|vkupe|oznamit|nejspis/.test(n));
  h.until(() => h.s().noDialog() || opening(0).includes('tru-v-nejspis'));
  const repeats: string[] = [];
  for (let i = 0; i < 60; i++) {
    h.play();
    h.play(); // the undo lands after the opening, so it does not take it back
    const [from, known] = [h.mix.started.length, ['tru-v-nasly', 'tru-v-vkupe'].every((n) => heardLines.heard(n))];
    h.undo();
    h.ticks(200);
    if (known) repeats.push(...opening(from));
  }
  // Both versions come first. After that only an ending not heard before may bring one back.
  expect(repeats.filter((n) => n === 'tru-v-nejspis').length).toBeLessThanOrEqual(2);
});

describe('the studio', () => {
  const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const catalog = read('../tools/lines-studio/catalog.json') as Catalog;

  it('has a catalog whose conversations can be told apart and whose lines exist', () => {
    const wrong: string[] = [];
    for (const [room, conversations] of Object.entries(catalog.rooms)) {
      const openers = conversations.flatMap((c) => c.openers);
      if (new Set(openers).size !== openers.length) wrong.push(`${room}: an opener is listed twice`);
      for (const c of conversations) {
        if (c.id !== c.openers[0] || !c.openers.every((o) => c.lines.includes(o)) || c.when === '') wrong.push(`${room} ${c.id}`);
        for (const l of c.lines) if (line(room, l) === null) wrong.push(`${room} ${c.id}: no line ${l}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('left the game’s file with decisions that hold', () => {
    const all = read('../src/data/undoRepeats.json') as Decisions;
    const wrong = Object.entries(all).flatMap(([room, ds]) => Object.entries(ds).map(([id, d]) => problem(catalog, room, id, d, new Set(fishLines(room)))));
    expect(wrong.filter((x) => x !== '')).toEqual([]);
  });

  it('refuses what the game could not follow, and takes a decision back', () => {
    const c = catalog.rooms.UTES![0]!;
    const fish = new Set(fishLines('UTES'));
    const check = (mode: Mode, alt?: string): string => problem(catalog, 'UTES', c.id, decide(catalog, {}, 'UTES', c.id, mode, alt).UTES![c.id]!, fish);
    expect([check('skip'), check('alt', [...fish][0])]).toEqual(['', '']);
    expect([check('alt', 'bank-m-fuj'), check('alt'), check('louder' as Mode)].every((x) => x !== '')).toBe(true);
    const decided = decide(catalog, {}, 'UTES', c.id, 'skip');
    expect(decide(catalog, decided, 'UTES', c.id, null)).toEqual({});
  });
});
