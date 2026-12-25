/**
 * The undo-repeat scan's reading of the room code (`conversationOrigins.ts`): which queued
 * lines the room picks between by chance or attempt, and which only fire by chance. It
 * decides which conversations the lines studio leaves out as varying by themselves.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { locate } from './conversationOrigins.js';

const at = (file: string, line: string): ReturnType<typeof locate> => {
  const n = readFileSync(file, 'utf8').split('\n').findIndex((l) => /\.add[dmv]\(/.test(l) && l.includes(`'${line}`));
  expect(n).toBeGreaterThanOrEqual(0);
  return locate(file, n + 1);
};

describe('conversation origins', () => {
  it('reads a switch on a variable drawn at random as a choice (ZAVAL)', () => {
    expect(at('src/rooms/zaval.ts', 'zav-v-sto').chosen).toBe(true);
  });
  it('reads a pure if/else on chance as a choice (TRUHLA)', () => {
    expect(at('src/rooms/truhla.ts', 'tru-v-poklad').chosen).toBe(true);
  });
  it('does not read a chance-timed trigger in an else-if chain as a choice (SLOUPY)', () => {
    expect(at('src/rooms/sloupy.ts', 'sl-v-opatrne').chosen).toBe(false);
  });
  it('marks a name built at runtime (DIRY)', () => {
    expect(at('src/rooms/diry.ts', 'dir-hs-konec')).toMatchObject({ built: true });
  });
  it('marks a line the original says more rarely on later attempts, without a choice (KUCHYNE)', () => {
    expect(at('src/rooms/kuchyne.ts', 'kuch-v-stolky1')).toMatchObject({ chosen: false, thinned: true });
  });
});
