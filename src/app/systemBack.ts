/**
 * What Android's system Back does in the game: Escape, except at the root.
 *
 * Escape is already the game's "back" — it closes the help, the credits, a record panel
 * or an Options overlay, skips a movie or KUFRIK's demonstration, closes Tetris, and takes
 * a room back to the map (the keyboard router in `main.ts`). So Back is delivered AS
 * Escape, through that same router, rather than restating what Escape means here.
 *
 * Two places where Escape is the wrong answer:
 *
 *   - **The map with nothing open on it.** Escape there re-enters the room the player came
 *     from — a keyboard convenience, but on Android, Back at an app's root is expected to
 *     leave it, and a Back that only ever bounces between the map and a room would be a
 *     trap. So the map's root is where Back leaves (to the background: see
 *     `src/platform/systemBack.ts`).
 *   - **Before boot finishes.** The router acts on screens that are not built yet, and the
 *     loading screen is itself a root.
 *
 * The feedback form is a `<dialog>`, which the router deliberately leaves alone and which
 * a synthetic Escape cannot close (only a trusted one does), so it is closed directly.
 */
import { tetrisModal } from './cheats.js';
import { ui } from './screenState.js';
import { booted } from './stageState.js';
import { initSystemBack as listen } from '../platform/systemBack.js';

/** True when Back has nothing left to close in the game and should leave the app. */
export function backLeavesApp(): boolean {
  if (!booted) return true;
  return ui.screen === 'map' && ui.mapInfoRoom === null && ui.mapOverlay === 'none' &&
    !ui.helpOpen && !tetrisModal();
}

/** Handle one Back press. Returns false when the app should go to the background. */
export function handleSystemBack(): boolean {
  if (ui.feedback?.isOpen()) {
    ui.feedback.close();
    return true;
  }
  if (backLeavesApp()) return false;
  const init = { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true };
  window.dispatchEvent(new KeyboardEvent('keydown', init));
  window.dispatchEvent(new KeyboardEvent('keyup', init));
  return true;
}

/** Listen for Back. Called once from `boot.ts`; a no-op off Android. */
export function initSystemBack(): void {
  listen(handleSystemBack);
}
