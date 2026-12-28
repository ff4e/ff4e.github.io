/**
 * Breaks the vector tiers' subtitles for the room they are drawn in.
 *
 * The browser's `SubtitleWrapper` (src/render/subtitles.ts): the message is measured in the
 * face, size and box `syncDomSubtitles` is about to draw it with, and broken into the fewest,
 * most even rows (subtitleBreaks.ts). `classic` keeps the original's breaks with its bitmap
 * font, and so do the vector tiers when their font did not load. A phone gets each message as
 * one row, and flows it itself (phoneSubtitleLayout.ts).
 */
import { vectorSubtitleText } from '../render/subtitleChars.js';
import { VECTOR_GEOM, subtitleScale, textBudget, tierTextScale } from '../render/subtitleGeom.js';
import { wrapEvenly, type WordWidths } from '../render/subtitleBreaks.js';
import { setSubtitleWrapper, type SubtitleSystem } from '../render/subtitles.js';
import { cutsceneSubs, room } from './gameState.js';
import { aiSubScale } from './introOverlay.js';
import { enhancedArtActive, graphics } from './renderSettings.js';
import { contentScaleFor, roomGeometry, stage } from './stageGeometry.js';
import { subFontFamily, subFontReady, subFontWeight } from './stageState.js';
import { tabletCaptionBox } from './subtitleDom.js';
import { phoneUi } from './touchButtons.js';

export interface CaptionMeasure {
  readonly font: string;
  /** The width a row may fill, CSS px. */
  readonly width: number;
}

/** The face at the size, and the row width, of text shrunk by `tier` in a `cssW` wide box. */
export function captionMeasure(
  cssW: number, boxScale: number, textScale: number, tier: number, family: string, weight: string | number,
): CaptionMeasure {
  const drawn = tierTextScale(textScale, boxScale, tier);
  return {
    font: `${weight} ${(VECTOR_GEOM.fontPx * drawn).toFixed(2)}px ${family}`,
    width: Math.floor(textBudget(cssW, drawn)),
  };
}

const vectorText = (): boolean => enhancedArtActive() && subFontReady;

/** What `sys`'s next message is drawn in, or null when the original's breaks stand. */
function measureFor(sys: SubtitleSystem): CaptionMeasure | null {
  if (!vectorText() || phoneUi()) return null;
  const cut = sys === cutsceneSubs;
  if (!cut && !room) return null;
  const { w, h } = sys.vectorScreen;
  const boxScale = cut ? contentScaleFor(w, h) : roomGeometry(room!).scale;
  const textScale = cut ? boxScale : subtitleScale(stage.scale, boxScale);
  const cssW = w * boxScale;
  const tier = graphics === 'ai' ? aiSubScale : 1;
  return captionMeasure(tabletCaptionBox(cssW)?.width ?? cssW, boxScale, textScale, tier, subFontFamily, subFontWeight);
}

/** Every word's width in one layout, unkerned as the glyphs are laid out. */
function measureWords(font: string, words: readonly string[]): WordWidths {
  const probe = document.createElement('div');
  probe.style.cssText =
    `position:absolute;visibility:hidden;white-space:pre;font:${font};` +
    `font-kerning:none;font-variant-ligatures:none`;
  for (const word of [...words, ' ']) {
    const span = document.createElement('span');
    span.textContent = vectorSubtitleText(word);
    probe.appendChild(span);
  }
  document.body.appendChild(probe);
  const widths = [...probe.children].map((el) => el.getBoundingClientRect().width);
  probe.remove();
  return { space: widths.pop()!, words: widths };
}

export function captionRows(text: string, { font, width }: CaptionMeasure): string[] {
  return wrapEvenly(text, (words) => measureWords(font, words), width);
}

/** What each system's rows were broken for; `''` for the original's breaks. */
const brokenFor = new WeakMap<SubtitleSystem, string>();
const keyOf = (m: CaptionMeasure | null): string =>
  m ? `${m.font}|${m.width}` : vectorText() && phoneUi() ? 'whole' : '';

export function initSubtitleWrap(): void {
  setSubtitleWrapper((sys, text) => {
    const m = measureFor(sys);
    const key = keyOf(m);
    brokenFor.set(sys, key);
    return m ? captionRows(text, m) : key ? [text] : null;
  });
}

/** Re-break the lines on screen if the tier, the size or the box changed under them. */
export function syncSubtitleWrap(sys: SubtitleSystem | null): void {
  if (sys?.active && brokenFor.get(sys) !== keyOf(measureFor(sys))) sys.rewrap();
}
