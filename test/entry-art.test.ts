/** A room entry's sound waits for the art of the tier the room will be SHOWN in, which can change mid-load. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  graphics: 'ai' as 'classic' | 'enhanced' | 'ai',
  curNum: 6,
  land: { ai: () => {}, enhanced: () => {} },
  ai: Promise.resolve(),
  enhanced: Promise.resolve(),
}));
vi.mock('../src/app/renderSettings.js', () => ({ get graphics() { return h.graphics; } }));
vi.mock('../src/app/art.js', () => ({
  get curNum() { return h.curNum; },
  ensureAiRoom: () => h.ai,
  ensureEnhancedArt: () => h.enhanced,
}));

import { entryArt, noteTierSwitch } from '../src/app/entryArt.js';

/** Start an entry in room 6 and return a reader for whether its art wait is over. */
function enter(): () => Promise<boolean> {
  let done = false;
  void entryArt(6).then(() => { done = true; });
  return async () => {
    await new Promise((r) => setTimeout(r, 0));
    return done;
  };
}
function switchTo(tier: typeof h.graphics): void {
  h.graphics = tier;
  noteTierSwitch();
}

describe('entryArt', () => {
  beforeEach(() => {
    h.graphics = 'ai';
    h.curNum = 6;
    h.ai = new Promise((r) => { h.land.ai = r; });
    h.enhanced = new Promise((r) => { h.land.enhanced = r; });
  });

  it('waits for the tier the entry started in', async () => {
    const done = enter();
    expect(await done()).toBe(false);
    h.land.ai();
    expect(await done()).toBe(true);
  });

  it('stops waiting for AI art when the tier becomes classic', async () => {
    const done = enter();
    expect(await done()).toBe(false);
    switchTo('classic');
    expect(await done()).toBe(true);
  });

  it('waits for the new tier when that one needs art too', async () => {
    const done = enter();
    switchTo('enhanced');
    expect(await done()).toBe(false);
    h.land.enhanced();
    expect(await done()).toBe(true);
  });

  it('is still waiting after a switch away and straight back', async () => {
    const done = enter();
    switchTo('classic');
    switchTo('ai');
    expect(await done()).toBe(false);
    h.land.ai();
    expect(await done()).toBe(true);
  });
});
