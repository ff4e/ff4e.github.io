/**
 * One frame of whatever screen is up, into the window: the room (capped, with its subtitles
 * and the UI layer), KUFRIK's briefcase story, the intro, or the map side (the map, the
 * credits over it, a story page). The interactive loop (`main.ts`) calls it once a frame
 * after the game has advanced; so does the store-asset capture (`storeAssets.ts`), into the
 * `--offscreen` window, so what it records is exactly what the TV shows.
 */
import { ui } from '../../src/app/screenState.js';
import { draw } from './game.js';
import { creditsShown, mapFrame, mapPresented } from './mapScreen.js';
import type { NativeAiScreen } from './nativeAiScreen.js';
import type { NativeSurface } from './nativeSurface.js';
import { introFrame } from './introScreen.js';
import { cutsceneCaptionOverlay, subtitleOverlay } from './roomSubtitles.js';
import { cutsceneFrame } from './cutsceneScreen.js';
import { paintUi, windowLayout } from './uiLayer.js';
import { roomCapH } from './roomFit.js';

/** What goes over the story's picture in the window: its KD-* captions, and the UI layer over them. */
function storyLayers(story: NativeSurface, alpha: number): { captions?: number | undefined; ui?: number | undefined } {
  const size = __native.windowSize();
  const rect = __native.presentRect(story.width, story.height);
  const caps = size && rect ? cutsceneCaptionOverlay(size[0], size[1], alpha, rect) : null;
  const win = windowLayout(story.width, story.height);
  const layer = win ? paintUi(win.w, win.h, win.picture) : null;
  return { captions: caps?.id, ui: layer?.surface?.id };
}

/**
 * Draw and present the screen that is up at `now`, `alpha` of the way to the next step.
 * `worked` is called just before the present (which waits for vsync: idle time, not work).
 * Returns whether anything was presented.
 */
export function presentFrame(target: NativeAiScreen, now: number, alpha: number, worked: () => void = () => {}): boolean {
  const story = ui.screen === 'room' ? cutsceneFrame() : null;
  if (story) {
    // KUFRIK's briefcase story, over the room it plays in: its picture, its captions, the legend.
    const over = storyLayers(story, alpha);
    worked();
    __native.presentTexture(story.id, over.captions, over.ui, true);
    return true;
  }
  if (ui.screen === 'room') {
    // Nothing is presented while a room loads, so the map's parchment frame stays up.
    const drawn = draw(target, alpha);
    // The room no larger than its cap (roomFit.ts): the subtitles, the legend and the
    // picture all take it from the one `capH`.
    const capH = roomCapH(target.scale);
    const subs = drawn ? subtitleOverlay(target.width, target.height, alpha, __native.presentRect(target.width, target.height, capH)) : null;
    const win = drawn ? windowLayout(target.width, target.height, capH) : null;
    const layer = win ? paintUi(win.w, win.h, win.picture) : null;
    worked();
    if (drawn) __native.present(subs?.id, layer?.surface?.id, capH);
    return drawn;
  }
  if (ui.screen === 'intro') {
    // The splash, or a movie frame with the skip hint over it. No legend (A4).
    const shown = introFrame(now);
    worked();
    if (shown) __native.presentTexture(shown.tex, shown.overlay);
    return !!shown;
  }
  const shown = mapFrame(now); // the map, the credits over it, or the story page
  const win = shown ? windowLayout(shown.width, shown.height) : null;
  const layer = win ? paintUi(win.w, win.h, win.picture) : null;
  worked();
  if (shown) __native.presentTexture(shown.id, undefined, layer?.surface?.id, !creditsShown());
  mapPresented();
  return !!shown;
}
