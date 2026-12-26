/**
 * The lines the 1998 game does not have (src/data/addedLines.ts): said after the 1998 line they
 * belong to when the loaded voices have them, and never otherwise.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as game from '../src/app/gameState.js';
import { UNDO_LINES } from '../src/core/undoLines.js';
import { loadScript, scriptedRooms } from '../tools/voiceover/lib/store.js';
import { roomHarness } from './undoRoomHarness.js';
import { restoreRandom, seedRandom } from './rng.js';

vi.mock('../src/app/frameClock.js', () => ({ wake: vi.fn() }));
vi.mock('../src/app/framePacing.js', () => ({ roomLoading: false }));
vi.mock('../src/app/phoneViewport.js', () => ({ continuePhoneRoom: vi.fn() }));
vi.mock('../src/app/touchButtons.js', () => ({ phoneUi: () => false }));
vi.mock('../src/app/solveMode.js', () => ({ inSolvemode: () => false }));
vi.mock('../src/platform/haptics.js', () => ({ hapticBlocked: vi.fn() }));

beforeEach(() => seedRandom('added-lines'));
afterEach(() => restoreRandom());

const put = (item: number, x: number, y?: number): void => {
  const it = game.room!.items[item]!;
  it.x = x;
  if (y !== undefined) it.y = y;
};

/** The rooms' 1998 lines about restarting that Undo follows, and what follows them. */
const cases: [string, string, () => void, string, string[]][] = [
  ['PRVNI', 'a wrong move', () => { put(4, 9); put(5, 6); }, '1st-v-najit', ['1st-m-zpet', '1st-v-1998']],
  ['PRVNI', 'the big fish is stuck', () => { game.room!.exitFish('little'); put(6, 23); put(2, 20); }, '1st-v-najit', ['1st-v-vratit']],
  ['PRAVIDLA', 'a wrong move', () => put(10, 35, 30), 'pra-v-spatne', ['pra-m-zpet']],
  ['VRAK', 'a wrong move', () => put(3, 7, 5), 'vrak-m-restart', ['vrak-v-zpet']],
  ['KNIHOVNA', 'the quarrel', () => { game.activeScript!.s.roompole[1] = 1; }, 'kni-v-vypni', ['kni-v-zpet']],
];

describe('added lines in the rooms', () => {
  it.each(cases)('%s, %s', (room, _why, arrange, after, added) => {
    const play = (has: boolean): string[] => {
      seedRandom('added-lines');
      const h = roomHarness(room, () => 10, () => has);
      h.ticks(5);
      arrange();
      const names = (): string[] => h.mix.started.map((v) => v.name);
      h.until(() => names().includes(after), 5000);
      h.until(() => h.s().noDialog(), 2000);
      const all = names();
      return all.slice(all.lastIndexOf(after) + 1);
    };
    expect(play(true)).toEqual(added);
    expect(play(false)).toEqual([]);
  });

  it('are all written in the voice-over scripts, where `vo pack` finds them', () => {
    const scripted = new Set(scriptedRooms().flatMap((r) => Object.entries(loadScript(r).lines))
      .filter(([, l]) => l.added).map(([name]) => name));
    const src = ['src/rooms', 'src/core', 'src/app'].flatMap((d) =>
      readdirSync(d).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(d, f), 'utf8'))).join('\n');
    const asked = [...src.matchAll(/canSay\('([^']+)'\)/g), ...src.matchAll(/say: '([^']+)'/g)].map((m) => m[1]!);
    expect(asked.length).toBeGreaterThanOrEqual(9);
    for (const name of [...asked, ...UNDO_LINES]) expect(scripted, name).toContain(name);
  });
});
