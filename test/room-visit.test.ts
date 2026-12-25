/** What the play statistics count as time, moves and an outcome (`src/core/roomVisit.ts`). */
import { describe, it, expect } from 'vitest';
import { IDLE_SECONDS, RoomVisit } from '../src/core/roomVisit.js';
import { parseStatsEvent } from '../src/core/statsEvents.js';

const engine = (presses = 0) => ({ presses, won: false, srecord: '' });
const visit = (stale: ReturnType<typeof engine> | null = null) => new RoomVisit(5, true, 3, stale, (r) => r.length);
const run = (v: RoomVisit, e: ReturnType<typeof engine>, seconds: number, demo = false, replay = false): void => {
  for (let i = 0; i < seconds; i++) v.tick(1000, e, demo, replay);
};

describe('RoomVisit', () => {
  it('keeps the moves of an attempt that a restart threw away', () => {
    const v = visit();
    const a = engine();
    run(v, a, 1);
    a.presses = 7;
    run(v, a, 1);
    a.presses = 8; // made after the last tick, then the room is rebuilt
    v.note('restarts');
    run(v, engine(2), 1);
    expect(v.report(true)).toMatchObject({ moves: 10, restarts: 1, solved: false, solution: null, ended: true });
  });

  it('counts a move made after the last tick once, however often it reports', () => {
    const v = visit();
    const e = engine();
    run(v, e, 1);
    e.presses = 1;
    expect(v.report(false)?.moves).toBe(1);
    run(v, e, 1);
    expect(v.report(true)?.moves).toBe(1);
  });

  it('does not read the room being left as this one', () => {
    const old = { presses: 40, won: true, srecord: 'llll' };
    const v = visit(old);
    run(v, old, 10);
    expect(v.report(true)).toBeNull();
    run(v, engine(1), 6);
    expect(v.report(true)).toMatchObject({ seconds: 6, moves: 1, solved: false });
  });

  it('takes the solution when the room is won, even if the player then restarts', () => {
    const v = visit();
    run(v, { presses: 9, won: true, srecord: 'llrr' }, 2);
    run(v, engine(), 2);
    expect(v.report(true)).toMatchObject({ solved: true, solution: 4, moves: 9 });
  });

  it('stops the clock on a game left open, and starts it again on a move', () => {
    const v = visit();
    const e = engine(1);
    run(v, e, IDLE_SECONDS + 1000);
    expect(v.report(false)?.seconds).toBe(IDLE_SECONDS);
    e.presses++;
    run(v, e, 10);
    expect(v.report(true)?.seconds).toBe(IDLE_SECONDS + 10);
  });

  it('leaves out what the player did not play', () => {
    const demo = visit();
    const e = engine();
    run(demo, e, 3, true);
    e.presses = 5;
    run(demo, e, 3, true);
    run(demo, e, 3);
    expect(demo.report(true)?.moves).toBe(0);

    const replay = visit();
    run(replay, engine(), 1);
    run(replay, engine(9), 60, false, true);
    expect(replay.report(true)).toBeNull();

    const misTap = visit();
    run(misTap, engine(), 2);
    expect(misTap.report(true)).toBeNull();
  });
});

describe('parseStatsEvent', () => {
  const good = {
    type: 'visit', session: 'a'.repeat(32), seq: 1, room: 5, seconds: 60, moves: 9, undos: 0, restarts: 0, deaths: 0,
    solved: true, solution: 9, first: true, progress: 3, ended: true,
  };
  const parse = (change: object) => parseStatsEvent(JSON.stringify({ ...good, ...change }));

  it('keeps the known fields and nothing else', () => {
    expect(parse({ email: 'x' })).toEqual(good);
  });

  it.each([
    { room: 73 }, { room: 0 }, { seconds: -1 }, { moves: 1.5 }, { moves: '9' }, { session: 'me' }, { solution: null },
    { solved: false }, { progress: 99 }, { type: 'other' },
  ])('refuses %o', (change) => {
    expect(parse(change)).toBeNull();
  });

  it('refuses markup in the free-text fields of a session', () => {
    const session = { type: 'session', session: good.session, page: 'about', platform: 'web', version: '1.0.58', touch: false, referrer: 'news.example' };
    expect(parseStatsEvent(JSON.stringify(session))).toEqual(session);
    expect(parseStatsEvent(JSON.stringify({ ...session, referrer: '<b>' }))).toBeNull();
    expect(parseStatsEvent(JSON.stringify({ ...session, version: '<b>' }))).toBeNull();
    expect(parseStatsEvent('not json')).toBeNull();
  });

  it('reads a session from before pages were reported as the game', () => {
    const old = { type: 'session', session: good.session, platform: 'web', version: '1.0.58', touch: false, referrer: '' };
    expect(parseStatsEvent(JSON.stringify(old))).toEqual({ ...old, page: 'game' });
    expect(parseStatsEvent(JSON.stringify({ ...old, page: 'other' }))).toBeNull();
  });
});
