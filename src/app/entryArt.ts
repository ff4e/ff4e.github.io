/**
 * The art a room entry waits for before it starts its sound and its story assets.
 *
 * Which art that is can CHANGE while it is downloading: the player can switch graphics
 * tier mid-load. `roomArtPending()` (art.ts) copes for free, because it is a predicate over
 * live state. A promise taken from the tier the entry STARTED in does not: `loadRoom` used
 * to chain the sound behind exactly that, so switching from `ai` to `classic` released the
 * frame and still held the room until the AI art nobody would see had arrived. Off the map
 * that left the parchment up for the whole download; on the other routes the room ran,
 * silent, under the loading overlay.
 *
 * So the wait is re-aimed at each switch. The art loaders are single-flight and cached,
 * which is what makes asking again cost nothing.
 */
import { curNum, ensureAiRoom, ensureEnhancedArt } from './art.js';
import { graphics } from './renderSettings.js';

let switched: Promise<void> | null = null;
let announceSwitch: () => void = () => {};

/** The graphics tier has changed: any entry waiting on the old tier's art looks again. */
export function noteTierSwitch(): void {
  switched = null;
  announceSwitch();
}

function nextTierSwitch(): Promise<void> {
  switched ??= new Promise<void>((resolve) => { announceSwitch = resolve; });
  return switched;
}

/** `classic` awaits nothing: its room does not hold for art, so its sound must not either. */
function tierArt(num: number): Promise<void> {
  if (graphics === 'ai') return ensureAiRoom(num);
  return graphics === 'enhanced' ? ensureEnhancedArt(num) : Promise.resolve();
}

/** Resolves once room `num` has the art of the tier it is going to be shown in. */
export async function entryArt(num: number): Promise<void> {
  for (;;) {
    const settled = await Promise.race([
      tierArt(num).then(() => true),
      nextTierSwitch().then(() => false),
    ]);
    // A room that is no longer the current one has nothing left to re-aim at.
    if (settled || curNum !== num) return;
  }
}
