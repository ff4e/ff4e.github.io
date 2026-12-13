/**
 * Android's system Back (the gesture, or the button), handed to the game.
 *
 * Capacitor's default answer to Back is `WebView.goBack()`, else finishing the activity.
 * Neither is right here: the game is one page with no history, so the default would
 * close the app from the middle of a room. `SystemBackPlugin.java` takes Back away from
 * that default and reports it as a `backButton` event instead; `handler` decides what it
 * means, and when it declines, the app goes to the background the way Back at the root
 * of any Android app does (`moveTaskToBack`, which keeps the game where it was).
 *
 * Android only. iOS has no system Back, and a browser's Back is the browser's.
 */
import { nativePlatform } from './nativeHost.js';

interface SystemBackPlugin {
  addListener(event: 'backButton', listener: () => void): Promise<unknown>;
  minimize(): Promise<void>;
}

/** `handler` returns true when it used the press, false to leave the app. */
export function initSystemBack(handler: () => boolean): void {
  if (nativePlatform() !== 'android') return;
  void import('@capacitor/core').then(({ registerPlugin }) => {
    const plugin = registerPlugin<SystemBackPlugin>('SystemBack');
    return plugin.addListener('backButton', () => {
      if (!handler()) void plugin.minimize().catch(() => undefined);
    });
  }).catch((e: unknown) => console.warn('systemBack: could not listen for Back', e));
}
