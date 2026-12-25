/**
 * Silence the game while the Android app is in the background.
 *
 * iOS takes a backgrounded app's audio away by itself (the engine's interruption repair
 * in `webAudioBackend.ts` exists for the way back). Android does not: a WebView's Web
 * Audio plays on after Home, so the room music carried on over the launcher — measured on
 * the emulator, the app's output stream stayed `started`. Pausing the WebView from the
 * native side does not help: the audio context renders on its own thread, and the music
 * loop is already scheduled on it.
 *
 * So the page does it, through the one pause the engine already has: the help overlay's
 * (`setModalPause`, which suspends the context and keeps every sound's place). The game
 * itself is frozen while hidden anyway — the frame loop runs on `requestAnimationFrame`,
 * which a hidden page does not get — so this makes it SOUND as frozen as it is.
 *
 * The help overlay holds the same pause, so this only takes one it did not find: a
 * player who leaves with the help open comes back to the help, still silent, and closing
 * it releases the pause as it always has.
 *
 * Android only. A browser tab keeps playing in the background, as it always has.
 */
import { audio } from './audioEngine.js';
import { ui } from './screenState.js';
import { nativePlatform } from '../platform/nativeHost.js';

let heldByBackground = false;

/** Follow the page's visibility. Exported for the unit test; boot wires it. */
export function onVisibilityChange(hidden: boolean): void {
  if (hidden) {
    if (heldByBackground || ui.helpOpen) return;
    heldByBackground = true;
    audio.setModalPause(true);
    return;
  }
  if (!heldByBackground) return;
  heldByBackground = false;
  audio.setModalPause(false);
}

/** Called once from `boot.ts`; a no-op off Android. */
export function initBackgroundAudio(): void {
  if (nativePlatform() !== 'android') return;
  document.addEventListener('visibilitychange', () => onVisibilityChange(document.hidden));
}
