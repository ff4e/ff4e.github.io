/**
 * Android's system Back (src/app/systemBack.ts): Escape through the keyboard router, except
 * where Back has to leave the app.
 *
 * What is pinned is the decision, not the router — what Escape does on each screen is the
 * router's business and has its own coverage. The two ways this could go wrong are a Back
 * that never leaves (a map that bounces back into the last room on every press) and a Back
 * that leaves from the middle of something the player could have closed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  booted: true,
  tetris: false,
  ui: {
    screen: 'map' as 'map' | 'room' | 'intro' | 'legimage',
    mapInfoRoom: null as number | null,
    mapOverlay: 'none' as 'none' | 'options' | 'credits',
    helpOpen: false,
    feedback: null as { isOpen: () => boolean; close: () => void } | null,
  },
}));
vi.mock('../src/app/screenState.js', () => ({ ui: mocks.ui }));
vi.mock('../src/app/cheats.js', () => ({ tetrisModal: () => mocks.tetris }));
vi.mock('../src/app/stageState.js', () => ({
  get booted() {
    return mocks.booted;
  },
}));

const { backLeavesApp, handleSystemBack } = await import('../src/app/systemBack.js');

let sent: string[];

beforeEach(() => {
  Object.assign(mocks.ui, { screen: 'map', mapInfoRoom: null, mapOverlay: 'none', helpOpen: false, feedback: null });
  mocks.booted = true;
  mocks.tetris = false;
  sent = [];
  class FakeKeyboardEvent {
    constructor(readonly type: string, readonly init: KeyboardEventInit) {}
  }
  vi.stubGlobal('KeyboardEvent', FakeKeyboardEvent);
  vi.stubGlobal('window', {
    dispatchEvent: (e: FakeKeyboardEvent) => {
      sent.push(`${e.type}:${e.init.code}`);
      return true;
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('handleSystemBack', () => {
  it('leaves the app from the bare map instead of re-entering the last room', () => {
    expect(handleSystemBack()).toBe(false);
    expect(sent).toEqual([]);
  });

  it('leaves the app while it is still booting', () => {
    mocks.booted = false;
    mocks.ui.screen = 'room';
    expect(backLeavesApp()).toBe(true);
    expect(handleSystemBack()).toBe(false);
    expect(sent).toEqual([]);
  });

  it('presses Escape for anything Escape closes', () => {
    const states: Array<() => void> = [
      () => { mocks.ui.screen = 'room'; },
      () => { mocks.ui.screen = 'intro'; },
      () => { mocks.ui.screen = 'legimage'; },
      () => { mocks.ui.mapInfoRoom = 12; },
      () => { mocks.ui.mapOverlay = 'options'; },
      () => { mocks.ui.mapOverlay = 'credits'; },
      () => { mocks.ui.helpOpen = true; },
      () => { mocks.tetris = true; },
    ];
    for (const [i, enter] of states.entries()) {
      Object.assign(mocks.ui, { screen: 'map', mapInfoRoom: null, mapOverlay: 'none', helpOpen: false });
      mocks.tetris = false;
      sent = [];
      enter();
      expect(handleSystemBack(), `state ${i}`).toBe(true);
      expect(sent, `state ${i}`).toEqual(['keydown:Escape', 'keyup:Escape']);
    }
  });

  it('closes the feedback form itself — a synthetic Escape cannot close a <dialog>', () => {
    const close = vi.fn();
    mocks.ui.feedback = { isOpen: () => true, close };
    expect(handleSystemBack()).toBe(true);
    expect(close).toHaveBeenCalledOnce();
    expect(sent).toEqual([]);
  });
});
