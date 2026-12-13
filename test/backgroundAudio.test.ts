/**
 * The Android app's background silence (src/app/backgroundAudio.ts).
 *
 * The pause is shared with the help overlay, so what is pinned is that the two never
 * release each other's hold: leaving and coming back must not unpause a help screen that
 * was already silent, and must always undo a pause it took.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  setModalPause: vi.fn<(on: boolean) => void>(),
  ui: { helpOpen: false },
}));
vi.mock('../src/app/audioEngine.js', () => ({ audio: { setModalPause: mocks.setModalPause } }));
vi.mock('../src/app/screenState.js', () => ({ ui: mocks.ui }));

let onVisibilityChange: typeof import('../src/app/backgroundAudio.js')['onVisibilityChange'];

beforeEach(async () => {
  vi.resetModules();
  mocks.setModalPause.mockReset();
  mocks.ui.helpOpen = false;
  ({ onVisibilityChange } = await import('../src/app/backgroundAudio.js'));
});

describe('background audio', () => {
  it('pauses on the way out and resumes on the way back, once each', () => {
    onVisibilityChange(true);
    onVisibilityChange(true);
    onVisibilityChange(false);
    onVisibilityChange(false);
    expect(mocks.setModalPause.mock.calls).toEqual([[true], [false]]);
  });

  it('leaves the help overlay\'s pause to the help overlay', () => {
    mocks.ui.helpOpen = true;
    onVisibilityChange(true);
    onVisibilityChange(false);
    expect(mocks.setModalPause).not.toHaveBeenCalled();
  });
});
