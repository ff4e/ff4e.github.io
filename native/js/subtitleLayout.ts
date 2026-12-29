/**
 * Where a native subtitle's glyphs go: the layout `src/app/subtitleDom.ts` gives the DOM, as
 * numbers a GPU can draw (native/js/subtitleDraw.ts).
 *
 * What a subtitle SAYS and where its rows sit is not decided here. It is the game's own,
 * shared with the browser: `SubtitleSystem` (src/render/subtitles.ts) stacks and scrolls the
 * rows, times them out and resolves the speaker colour, `subtitleBreaks.ts` breaks a message
 * into rows from the widths `wrapForBox` measures, and `subtitleGeom.ts` holds every rule the
 * vector renderer measures from (size, readable band, fit-to-room, wave, stroke, bevel). All
 * are DOM-free and imported, not restated.
 *
 * What IS restated is the part of `syncDomSubtitles` that composes those rules — the
 * desktop branch (no phone word flow, no tablet layout: a TV is neither) — because it is
 * welded to DOM mechanics there: the fit is measured with a hidden span, the glyphs are
 * inline-blocks centred by `text-align` and the wave is Web Animations keyframes. Sharing it would mean restructuring the web
 * renderer for a host the web does not ship, so the copy is pinned instead: any change to
 * that function fails `npm run test` until this file has been re-read against it.
 *
 * Coordinates are CSS px in the room's on-screen box, with (0, 0) at its top-left — the
 * box `#screen` and the subtitle layer share. Rows that stand under the room are past its `cssH`.
 */
import {
  VECTOR_GEOM,
  bevelBottomRgb,
  bevelSpan,
  fitBlockFontPx,
  fitScreenW,
  lineAnchor,
  revealStep,
  strokeWidth,
  textBudget,
  tierTextScale,
} from '../../src/render/subtitleGeom.js';
import { vectorSubtitleText } from '../../src/render/subtitleChars.js';
import { wrapEvenly } from '../../src/render/subtitleBreaks.js';
import { BORDER_SCROLL_TICKS, tabletSubtitleLineY, tabletSubtitleWaveDy } from '../../src/app/tabletSubtitleLayout.js';
import { depthBelow, rowsBelow, shiftBelow } from '../../src/app/subtitleBelow.js';
import type { SubtitleSystem } from '../../src/render/subtitles.js';

/** One row as the subtitle system hands it to a vector renderer. */
export type SubtitleRow = ReturnType<SubtitleSystem['debugLines']>[number];

/** The face the text is drawn in: what a browser would measure, from the host's font. */
export interface SubtitleFace {
  /** Each character's advance at `fontPx`, in CSS px (unkerned: one glyph at a time). */
  advances(chars: readonly string[], fontPx: number): number[];
  /** `[ascent, descent, lineGap]` at `fontPx`, in CSS px — a CSS line box's parts. */
  metrics(fontPx: number): readonly [number, number, number];
}

/** `syncDomSubtitles`' geometry arguments, and the tier's shrink. */
export interface SubtitleBox {
  /** The room's on-screen box, CSS px. */
  readonly cssW: number;
  readonly cssH: number;
  /** CSS px per native px of the room: the box's own scale. */
  readonly boxScale: number;
  /** The text's scale before the readable band (`subtitleScale(stage.scale, boxScale)`). */
  readonly textScale: number;
  /** The `ai` tier's shrink of the text (`aiSubScale`). */
  readonly tier: number;
  /** The free height under the room for rows to stand in, CSS px (the browser's `captionSpace`). */
  readonly space?: number;
}

/** What the layout reads from a subtitle system: its rows and the native box they centre in. */
export type SubtitleSource = Pick<SubtitleSystem, 'debugLines' | 'vectorScreen'>;

export interface LaidGlyph {
  readonly ch: string;
  /** The glyph's pen (left edge, baseline), CSS px, before the wave. */
  readonly x: number;
  /** The wave's vertical offset now, CSS px. */
  readonly dy: number;
}

export interface LaidLine {
  readonly id: number;
  /** Font size the glyphs are drawn at, CSS px (the CSS font string's, to 0.01 px). */
  readonly fontPx: number;
  /** The line's baseline, CSS px. */
  readonly baseline: number;
  /** The outline's width (centred on the glyph's outline: half of it is outside). */
  readonly strokeW: number;
  /** The bevel: `top` colour down to `bevelTop`, ramping to `bottom` at `bevelBottom` (baseline-relative). */
  readonly top: readonly [number, number, number];
  readonly bottom: readonly [number, number, number];
  readonly bevelTop: number;
  readonly bevelBottom: number;
  /** The glyphs that are showing: a space inks nothing and a glyph shows once its wave starts. */
  readonly glyphs: readonly LaidGlyph[];
}

export interface SubtitleFrame {
  readonly lines: readonly LaidLine[];
}

/** The `ai` tier's shrink of the subtitle text. restates src/app/introOverlay.ts `export let aiSubScale =` @ a11052ca99b4 */
export const AI_SUB_SCALE = 0.75;

/** The outline colour: `-webkit-text-stroke`'s `rgb(5,5,12)` (subtitleDom.ts). */
export const STROKE_RGB = 0x05050c;

// restates src/app/subtitleDom.ts `const WAVE_KEYFRAMES =` @ 2f415f9fdb67
const WAVE_KEYFRAMES = 24;

/** A CSS length as the browser lays it out: LayoutUnit, 1/64 px. */
const layoutUnit = (v: number): number => Math.round(v * 64) / 64;

/**
 * The wave's offset at phase `p`, as the compositor runs it: `waveFrames`' keyframes —
 * the wave of a line on the room's border, which only ever rises, sampled 25 times, each
 * written `toFixed(2)` — interpolated linearly, held at the last one once the wave is over.
 * Not the curve itself: the browser shows the approximation.
 * restates src/app/subtitleDom.ts `function waveFrames(` @ a692c320ad5b
 */
export function sampledWaveDy(p: number, amp: number): number {
  const at = (k: number): number => Number(tabletSubtitleWaveDy((k / WAVE_KEYFRAMES) * VECTOR_GEOM.waveLen, amp).toFixed(2));
  const q = Math.max(0, Math.min(1, p / VECTOR_GEOM.waveLen)) * WAVE_KEYFRAMES;
  const k = Math.min(WAVE_KEYFRAMES - 1, Math.floor(q));
  return at(k) + (at(k + 1) - at(k)) * (q - k);
}

/**
 * `text` as the rows it is drawn in inside `box` (the browser's subtitleWrap.ts, whose
 * measurement this restates: words unkerned, at the size the text is drawn at).
 * restates src/app/subtitleWrap.ts `export function captionMeasure(` @ dd48ed118bf8
 * restates src/app/subtitleWrap.ts `function measureWords(` @ c48075dc8a50
 */
export function wrapForBox(face: SubtitleFace, text: string, box: SubtitleBox): string[] {
  const textScale = tierTextScale(box.textScale, box.boxScale, box.tier);
  const fontPx = Number((VECTOR_GEOM.fontPx * textScale).toFixed(2));
  const width = (word: string): number =>
    face.advances([...vectorSubtitleText(word)], fontPx).reduce((s, a) => s + a, 0);
  return wrapEvenly(text, (words) => ({ words: words.map(width), space: width(' ') }),
    Math.floor(textBudget(box.cssW, textScale)));
}

interface Built {
  /** The message's fit, decided once when the row was built (`DomLine.fit`). */
  readonly fit: number;
  /** The row's place, and the move to it from the last one, started at tick `at`. */
  from: number;
  to: number;
  at: number;
}

/** Where a row is at `now`: the browser's linear `transition` between its places. */
const placeAt = (b: Built, now: number): number =>
  b.from + (b.to - b.from) * Math.max(0, Math.min(1, (now - b.at) / BORDER_SCROLL_TICKS));

/**
 * The layout of one subtitle system's rows, kept across frames as `syncDomSubtitles` keeps its
 * layer: a row's fit is decided when it first appears and kept while it
 * lives, and a change of font or fit budget rebuilds them all.
 */
export class SubtitleLayout {
  /**
   * By row id — and row ids are only unique within one `SubtitleSystem` (each starts at 1),
   * and a room entry or a restart makes a new one. So the cache belongs to `source`, and is
   * dropped when the source changes or shows nothing (`reset`).
   */
  private readonly built = new Map<number, Built>();
  private source: SubtitleSource | null = null;
  private lastFont = '';
  private lastFitW = 0;
  /** How many of the rows stand below the room (`Layer.depth`). */
  private depth = 0;

  constructor(private readonly face: SubtitleFace) {}

  /**
   * Where everything is at `now` — the game's tick count, with the fraction of the tick that
   * has passed (a glyph's wave runs on wall time in the browser, between ticks).
   *
   * restates src/app/subtitleDom.ts `export function syncDomSubtitles(` @ af83fda7e9aa
   * — its desktop `ai` branch: `detached` and `tablet` false, `ai` (and so `onBorder`) true,
   * the layer at the room's box.
   */
  layout(source: SubtitleSource, now: number, box: SubtitleBox, fontKey = ''): SubtitleFrame {
    if (source !== this.source) this.reset();
    this.source = source;
    const rows = source.debugLines();
    const { w: screenW, h: screenH } = source.vectorScreen;
    const textScale = tierTextScale(box.textScale, box.boxScale, box.tier);
    const fontPx = VECTOR_GEOM.fontPx * textScale;
    const fontCss = Number(fontPx.toFixed(2));
    const font = `${fontKey} ${fontCss}`;
    const fitW = fitScreenW(screenW, box.boxScale, textScale);
    if (font !== this.lastFont || fitW !== this.lastFitW) this.built.clear();
    this.lastFont = font;
    this.lastFitW = fitW;
    const want = new Set(rows.map((t) => t.id));
    for (const id of this.built.keys()) if (!want.has(id)) this.built.delete(id);

    // One fit per message: the smallest of its rows' (`fitBlockFontPx`), rows already built
    // keeping theirs.
    const blockFit = new Map<number, number>();
    const blockNatural = new Map<number, number[]>();
    for (const t of rows) {
      const b = this.built.get(t.id);
      if (b) {
        const cur = blockFit.get(t.block);
        if (cur === undefined || b.fit < cur) blockFit.set(t.block, b.fit);
        continue;
      }
      const natural = this.width(vectorSubtitleText(t.obsah), fontCss) / textScale;
      const list = blockNatural.get(t.block);
      if (list) list.push(natural);
      else blockNatural.set(t.block, [natural]);
    }
    for (const [block, naturals] of blockNatural) {
      const f = fitBlockFontPx(naturals, fitW) / VECTOR_GEOM.fontPx;
      const cur = blockFit.get(block);
      if (cur === undefined || f < cur) blockFit.set(block, f);
    }

    const below = rowsBelow(box.space ?? 0, textScale, this.lineBox(fontCss).boxH);
    this.depth = depthBelow(this.depth, rows.map((t) => t.cilys), below.fits);
    const lines: LaidLine[] = [];
    const amp = lineAnchor(0, screenH).amp * textScale;
    for (const t of rows) {
      let b = this.built.get(t.id);
      const fit = b?.fit ?? blockFit.get(t.block)!;
      const fs = fontPx * fit;
      const lineCss = fit === 1 ? fontCss : Number(fs.toFixed(2));
      const { inset, boxH } = this.lineBox(lineCss);
      const y = tabletSubtitleLineY(box.cssH, t.cilys, textScale, boxH, strokeWidth(fs)) + shiftBelow(t.cilys, this.depth, below);
      if (!b) {
        b = { fit, from: y, to: y, at: now };
        this.built.set(t.id, b);
      } else if (y !== b.to) {
        b.from = placeAt(b, now);
        b.to = y;
        b.at = now;
      }
      const baseline = placeAt(b, now) + inset;
      const chars = [...vectorSubtitleText(t.obsah)];
      const adv = this.face.advances(chars, lineCss).map((a) => Math.ceil(a * 64) / 64);
      let x = layoutUnit((box.cssW - adv.reduce((s, a) => s + a, 0)) / 2);
      const cas = now - t.startcount;
      const step = revealStep(chars.length);
      const glyphs: LaidGlyph[] = [];
      chars.forEach((ch, i) => {
        const p = cas * VECTOR_GEOM.wavePerTick - (i + 1) * step;
        if (ch !== ' ' && p >= 0) glyphs.push({ ch, x, dy: sampledWaveDy(p, amp) });
        x += adv[i]!;
      });
      const [r, g, bl] = t.rgb;
      const { top, bottom } = this.bevel(fs, lineCss);
      lines.push({
        id: t.id, fontPx: lineCss, baseline, strokeW: strokeWidth(fs),
        top: [r, g, bl], bottom: bevelBottomRgb(r, g, bl), bevelTop: top, bevelBottom: bottom, glyphs,
      });
    }
    return { lines };
  }

  /**
   * Forget every row: `clearDomSubtitles`, which the browser calls whenever the room shows no
   * subtitle (framePainter.ts `updateRoomSubtitles`) and which drops the layer's rows with it.
   */
  reset(): void {
    this.built.clear();
    this.source = null;
    this.lastFont = '';
    this.lastFitW = 0;
    this.depth = 0;
  }

  /**
   * `measureTextWidth`: one run of the text, unkerned.
   * restates src/app/subtitleMeasure.ts `function measureTextWidth(` @ 88dfd694f3ec
   */
  private width(text: string, fontPx: number): number {
    return this.face.advances([...text], fontPx).reduce((s, a) => s + a, 0);
  }

  /**
   * `measureBaseline`, from the face's metrics: half the line gap above the ascent, as CSS
   * splits it, each metric a whole pixel as Chromium rounds them. The lowest row stands on
   * the room's border by its descent, so a fraction kept here would lift it off the browser's.
   * restates src/app/subtitleMeasure.ts `function measureBaseline(` @ 6bffafa1dbd0
   */
  private lineBox(fontCss: number): { asc: number; desc: number; inset: number; boxH: number } {
    const [asc, desc, gap] = this.face.metrics(fontCss).map(Math.round) as [number, number, number];
    return { asc, desc, inset: gap / 2 + asc, boxH: asc + desc + gap };
  }

  /**
   * The bevel's ends relative to the baseline, as the browser places them. The ramp is
   * `bevelSpan`, written as percentages of the line box the baseline was measured in, and
   * applied to the fill span — an inline box, whose background is its content area (ascent
   * + descent, no line gap). The two agree for a face with no line gap; FreeSans has one.
   */
  private bevel(fs: number, fontCss: number): { top: number; bottom: number } {
    const { asc, desc, inset, boxH } = this.lineBox(fontCss);
    const ramp = bevelSpan(fs);
    const at = (v: number): number => -asc + (Number((((inset + v) / boxH) * 100).toFixed(2)) / 100) * (asc + desc);
    return { top: at(ramp.top), bottom: at(ramp.bottom) };
  }
}
