/**
 * The control-panel HUD (TOvl, Uovl.pas) — faithful compositing + hit-testing of
 * the panel.ffp overlay. The panel is drawn as seven horizontal bands (big-fish
 * D-pad, swap, little-fish D-pad, save, load, exit, restart), each taken from the
 * colour-variant image matching that element's state (VykresliPanel o_normal,
 * Uovl.pas:478-497), plus a "lit" arrow overlay when a direction is pressed, plus the
 * port's UNDO button above SAVE (panelUndo.ts).
 */
import { PANEL_W, PANEL_H, PANEL_IMAGES } from '../data/ffp.js';
import { OBLUNDO, UNDO_REGION, undoButtonBlits } from './panelUndo.js';

/** Options-image indices in panel.ffp (Uovl.pas:25-28). */
export const OPTIONS_IMG = 4; // 'options1' — the options sub-panel background
export const OPTAKT_IMG = 5; // 'options2' — the "active" highlight variants
export const SCROLL_MIN = 6; // 'sc1' — first scroll frame
export const SCROLL_MAX = 15; // 'sc10' — last scroll frame (= fully-open options)

/** Colour-variant image indices (Uovl.pas:21-24). */
export const SEDY = 0; // grey / disabled
export const ORANZOVY = 1; // orange / available
export const ZLUTY = 2; // yellow / active fish
export const SVITICI = 3; // lit / pressed

/** Per-element colour state + pressed direction (0 none, 1-4 little, 5-8 big). */
export interface PanelState {
  velka: number;
  space: number;
  mala: number;
  save: number;
  load: number;
  abort: number;
  restart: number;
  /** The port's UNDO button (panelUndo.ts): no Uovl.pas counterpart. */
  undo: number;
  pressedDir: number;
}

/** Full-width horizontal bands: [stateKey, topRow, bottomRow] (Uovl.pas:480-486). */
const BANDS: [keyof PanelState, number, number][] = [
  ['velka', 0, 148],
  ['space', 149, 171],
  ['mala', 172, 317],
  ['save', 318, 335],
  ['load', 336, 353],
  ['abort', 354, 371],
  ['restart', 372, 394],
];

/** Lit-arrow overlay rectangles per pressed direction (Uovl.pas:487-496): [left,top,width,height]. */
const PRESSED_REGION: Record<number, [number, number, number, number]> = {
  5: [51, 0, 51, 49], // big up
  6: [52, 98, 50, 48], // big down
  7: [3, 46, 47, 51], // big left
  8: [105, 48, 45, 48], // big right
  1: [52, 171, 48, 49], // little up
  2: [52, 269, 49, 47], // little down
  3: [3, 218, 46, 51], // little left
  4: [105, 219, 45, 48], // little right
};

/**
 * ── The voices row: the port's addition to the Options face ──────────────────
 * The original face has one language row, SUBTITLES. The port also speaks English (the
 * voice-over in tools/voiceover), so the face gets a second row, VOICES, with the same
 * buttons. panel.ffp is one bitmap with the stone and lettering baked in, so the row is
 * built out of ALTAR's own pixels, by copying rectangles of the 1998 options image:
 *
 *  - the SUBTITLES block (rows 217..294: stone, label, flags, stone) moves up 20 rows into
 *    the empty stone under the music slider. It starts at SPLIT_ROW (optionsLayout.ts), so
 *    the landscape phone cut still runs through plain stone.
 *  - VOICES goes under it, 55 rows below where SUBTITLES was: a band of plain stone, the
 *    label on it, and the Czech and English buttons. The label is MUSIC VOLUME's, glow and
 *    all, cut down to its glow's two ends and the letters V, O, I, C, E and S. The "off"
 *    slot stays stone: talk volume is how speech is turned down.
 *  - HELP moves down 21 rows, clear of the EXIT OPTIONS corner, which stays put.
 *
 * Every step is a rectangle copy, and nothing is drawn by hand. That keeps the face
 * ALTAR's art and lets the AI tier (panelAi.ts) repeat the same copies on its upscaled
 * image. There the stone is smooth enough that a hard edge between two copies shows, so
 * the edges a copy marks `soft` fade in (SOFT_EDGE pixels for the stone); each such edge lies on
 * stone or glow an earlier copy has already put down, which is why the copies overlap. The
 * faithful 256-colour face draws them hard, as its noisy stone hides the joins. The OBLMYSI
 * regions and the lit buttons (optionsHighlights) move with their blocks.
 */
export const SUBTITLES_DY = -20;
export const VOICES_DY = 55;
export const HELP_DY = 21;
export const SOFT_EDGE = 3;

/** How many pixels each edge of a copy fades in over in the AI tier (absent: cut). */
export type SoftEdges = Readonly<Partial<Record<'t' | 'r' | 'b' | 'l', number>>>;

/** [image, sx, sy, w, h, dx, dy, soft]: copy a w x h rectangle of one panel.ffp image to (dx, dy). */
export type Blit = readonly [img: number, sx: number, sy: number, w: number, h: number, dx: number, dy: number, soft?: SoftEdges];

/** MUSIC VOLUME's glow (its letters on rows 158..168), and where VOICES' goes. */
const MUSIC_LABEL_TOP = 149;
const MUSIC_LABEL_H = 25;
const VOICES_LABEL_TOP = 273;

/**
 * VOICES out of MUSIC VOLUME: [source x, width, x, soft edges], drawn in this order. The glow's
 * left end, VO and IC in pairs (so they keep their own spacing), S (from MUSIC), E (from
 * VOLUME) and the glow's right end. Neighbours overlap by a column of the glow between two
 * letters and cross-fade there, so the AI tier's smooth glow shows no join; E is drawn after
 * S, as the column left of MUSIC's S is U's.
 */
const VOICES_PIECES: readonly (readonly [number, number, number, SoftEdges])[] = [
  [11, 7, 41, { t: 1, b: 1, l: 1 }], // the glow's left end, up to M
  [69, 25, 47, { t: 1, b: 1, l: 1 }], // VO
  [50, 17, 71, { t: 1, b: 1, l: 1 }], // IC
  [42, 9, 98, { t: 1, b: 1 }], // S
  [126, 12, 87, { t: 1, b: 1, l: 1, r: 1 }], // E
  [136, 13, 106, { t: 1, b: 1, l: 1, r: 1 }], // the glow's right end, after E
];

const voicesLabel = (): Blit[] =>
  VOICES_PIECES.map(([sx, w, x, soft]) => [OPTIONS_IMG, sx, MUSIC_LABEL_TOP, w, MUSIC_LABEL_H, x, VOICES_LABEL_TOP, soft]);

const S = SOFT_EDGE;

/** The face's base picture, relaid out (see above), in drawing order. */
export const OPTIONS_LAYOUT: readonly Blit[] = [
  // SUBTITLES, moved up: the block and the stone under it, rows 217..294 -> 197..274.
  [OPTIONS_IMG, 0, 217, PANEL_W, 75 + S, 0, 217 + SUBTITLES_DY, { t: S }],
  // VOICES: plain stone for its label (from under the subtitle buttons, clear of the AI art's
  // blur of their bottom edge), the label, then the Czech and English buttons, short of "off".
  [OPTIONS_IMG, 0, 289, PANEL_W, 30 + S, 0, 272, { t: S, b: S }],
  ...voicesLabel(),
  [OPTIONS_IMG, 0, 247, 100, 39 + S, 0, 247 + VOICES_DY, { t: S, r: S }],
  // HELP, moved down, short of the EXIT OPTIONS corner (x >= 112).
  [OPTIONS_IMG, 0, 320, 108, 35, 0, 320 + HELP_DY, { t: S, r: S, b: S }],
];

/** The options image relaid out: what the faithful face draws first (Usek(options,0,394)). */
const relaid = new WeakMap<Uint8Array, Uint8Array>();
export function relaidOptions(images: readonly Uint8Array[]): Uint8Array {
  const src = images[OPTIONS_IMG]!;
  let out = relaid.get(src);
  if (!out) {
    out = src.slice();
    for (const b of OPTIONS_LAYOUT) blit(out, images, b);
    relaid.set(src, out);
  }
  return out;
}

/**
 * Mouse hit-regions (oblmysi, Uovl.pas:99-117): the normal panel (1..16) plus the
 * options sub-panel (16..23). type 1 = circle [1, cx, cy, r]; type 2 = rect
 * [2, x1, y1, x2, y2].
 *
 * The port's voice-language row (25, 26) is not in the original, and it moves the
 * subtitle buttons and Help down the face to make room: see OPTIONS_LAYOUT. 24 is the
 * port's Undo (keyTables.ts): the touch bar's button, and on this panel the UNDO button
 * above SAVE (panelUndo.ts). It belongs to the normal panel, so `hitTest` takes it out of
 * the options range it is numbered inside.
 */
export const OBLMYSI: readonly (readonly number[])[] = [
  [], // 0 unused
  [1, 75, 197, 20], // 1  little up
  [1, 76, 290, 20], // 2  little down
  [1, 28, 242, 20], // 3  little left
  [1, 124, 243, 20], // 4  little right
  [1, 76, 243, 54], // 5  select little
  [1, 75, 25, 20], // 6  big up
  [1, 76, 118, 20], // 7  big down
  [1, 28, 71, 20], // 8  big left
  [1, 124, 72, 20], // 9  big right
  [1, 76, 72, 54], // 10 select big
  [2, 25, 149, 132, 167], // 11 swap
  [2, 0, 318, 59, 335], // 12 save
  [2, 0, 336, 75, 353], // 13 load
  [2, 0, 354, 86, 371], // 14 exit (abort)
  [2, 0, 372, 99, 392], // 15 restart
  [2, 114, 332, 154, 394], // 16 options (roh)
  [2, 12, 77, 141, 93], // 17 sound-effects volume slider (oblsnd)
  [2, 12, 126, 141, 142], // 18 voices volume slider (obltalk)
  [2, 12, 175, 141, 191], // 19 music volume slider (oblmusic)
  [2, 6, 251 + SUBTITLES_DY, 50, 281 + SUBTITLES_DY], // 20 subtitles: Czech (obltitcz)
  [2, 52, 251 + SUBTITLES_DY, 99, 281 + SUBTITLES_DY], // 21 subtitles: English (obltiteng)
  [2, 101, 251 + SUBTITLES_DY, 147, 281 + SUBTITLES_DY], // 22 subtitles: off (obltitno)
  [2, 18, 323 + HELP_DY, 94, 354 + HELP_DY], // 23 help (oblhelp)
  UNDO_REGION, // 24 undo: the port's, the touch bar's Undo too (panelUndo.ts)
  [2, 6, 251 + VOICES_DY, 50, 281 + VOICES_DY], // 25 voices: Czech (the port's)
  [2, 52, 251 + VOICES_DY, 99, 281 + VOICES_DY], // 26 voices: English (the port's)
];

/** The last region index of each panel state (ZjistiOblast, Uovl.pas:612-616), widened for the voices. */
export const OBLROH = 16;
export const NOBLMYSI = 26;

/**
 * ZjistiOblast (Uovl.pas:608): the region index at panel (x,y), or 0. The active
 * region range depends on the panel state — the normal panel exposes 1..16, the
 * options sub-panel exposes 16..23 (the corner button is shared by both). The port
 * adds undo (24) to the normal panel and the voices row (25, 26) to the options.
 */
export function hitTest(x: number, y: number, options = false): number {
  const lo = options ? OBLROH : 1;
  const hi = options ? NOBLMYSI : OBLROH;
  for (let i = lo; i <= hi; i++) {
    if (i !== OBLUNDO && inRegion(OBLMYSI[i]!, x, y)) return i;
  }
  return !options && inRegion(OBLMYSI[OBLUNDO]!, x, y) ? OBLUNDO : 0;
}

function inRegion(o: readonly number[], x: number, y: number): boolean {
  if (o[0] === 1) {
    const dx = x - o[1]!;
    const dy = y - o[2]!;
    return dx * dx + dy * dy <= o[3]! * o[3]!;
  }
  return o[0] === 2 && x >= o[1]! && y >= o[2]! && x <= o[3]! && y <= o[4]!;
}

/**
 * PomObl (Uovl.pas:627): the 0..12 slider index a click at panel x maps to, for the
 * three volume sliders (their handle track runs x 12..141 in 10px steps).
 */
export function sliderIndex(x: number): number {
  return Math.max(0, Math.min(12, Math.floor((x - 12) / 10)));
}

/**
 * The inverse: a panel x that `sliderIndex` maps back to exactly this index.
 *
 * It exists for the touch Options (`src/app/touchOptions.ts`), which is plain HTML and
 * has a 0..12 number where the panel has a click position. Dispatching a volume change
 * through `panelAction(17..19, sliderX(i))` keeps that UI inside the one table that
 * defines what a panel press IS — hrac_nespi and all — instead of reaching past it into
 * `setVolume`. The alternative was to open-code `12 + i * 10` in an HTML module, which
 * would have put the panel's pixel geometry in a second file; here the pair sits
 * together and `test/hud-options.test.ts` round-trips all thirteen steps.
 */
export function sliderX(index: number): number {
  return 12 + Math.max(0, Math.min(12, Math.floor(index))) * 10;
}

function usek(out: Uint8Array, src: Uint8Array, top: number, bottom: number): void {
  const from = top * PANEL_W;
  const to = (bottom + 1) * PANEL_W;
  out.set(src.subarray(from, to), from);
}

function region(out: Uint8Array, src: Uint8Array, [left, top, width, height]: number[]): void {
  for (let row = top!; row <= top! + height!; row++) {
    const off = row * PANEL_W + left!;
    out.set(src.subarray(off, off + width!), off);
  }
}

/**
 * VykresliPanel (Uovl.pas:375), normal panel: composite the indexed 155x395 image. The
 * UNDO button goes on last, over a lit K arrow's rectangle, which reaches under it. Its
 * U and N are not rectangle copies: `undoInk` lays them on, as it needs the palette.
 */
export function composePanel(images: readonly Uint8Array[], st: PanelState): Uint8Array {
  const out = new Uint8Array(PANEL_W * PANEL_H);
  for (const [key, top, bottom] of BANDS) {
    usek(out, images[colourIndex(st[key])]!, top, bottom);
  }
  const reg = PRESSED_REGION[st.pressedDir];
  if (reg) region(out, images[SVITICI]!, reg);
  for (const b of undoButtonBlits(colourIndex(st.undo))) blit(out, images, b);
  return out;
}

/** A state's colour-variant image, clamped as VykresliPanel's bands are. */
export function colourIndex(state: number): number {
  return Math.min(Math.max(state, 0), PANEL_IMAGES - 1);
}

/** Subtitle-highlight left edge for each mode (Uovl.pas:465-467); the voices row uses the same columns. */
const SUBTITLE_HIGHLIGHT_X: Record<'cz' | 'en' | 'off', number> = { cz: 5, en: 52, off: 100 };
/** Slider-handle Y per category (Cudlik ...,85/134/183; Uovl.pas:470-472). */
const HANDLE_Y = { effect: 85, voice: 134, music: 183 } as const;

/** Live state of the options sub-panel needed to render it. */
export interface OptionsState {
  /** Slider indices 0..12 for effects / voices / music (tahlo_snd/talk/music). */
  volume: { effect: number; voice: number; music: number };
  /** Current subtitle mode (drives the highlighted Czech/English/off button). */
  subtitles: 'cz' | 'en' | 'off';
  /** Current voice language (drives the highlighted button of the port's voices row). */
  voices: 'cz' | 'en';
  /** True while the help screen is open (highlights the help button). */
  helpActive: boolean;
  /** Scroll frame to overlay (6..15) during the open/close animation, or -1 for none. */
  scrollFrame: number;
}

/**
 * The lit buttons for a state, from optakt, at their places on the relaid-out face.
 * Each is the original's `Region(optakt, x, y, w, h)`, which copies h+1 rows (see `region`).
 */
export function optionsHighlights(st: OptionsState): Blit[] {
  const sx = SUBTITLE_HIGHLIGHT_X[st.subtitles];
  const vx = SUBTITLE_HIGHLIGHT_X[st.voices];
  const out: Blit[] = [
    [OPTAKT_IMG, sx, 250, 47, 34, sx, 250 + SUBTITLES_DY],
    [OPTAKT_IMG, vx, 250, 47, 34, vx, 250 + VOICES_DY],
  ];
  if (st.helpActive) out.push([OPTAKT_IMG, 18, 323, 76, 32, 18, 323 + HELP_DY]);
  return out;
}

function blit(out: Uint8Array, images: readonly Uint8Array[], [img, sx, sy, w, h, dx, dy]: Blit): void {
  const src = images[img]!;
  for (let row = 0; row < h; row++) {
    const from = (sy + row) * PANEL_W + sx;
    out.set(src.subarray(from, from + w), (dy + row) * PANEL_W + dx);
  }
}

/**
 * Cudlik (Uovl.pas:410): blit the 17x17 slider-handle sprite centred at (x,y),
 * skipping its transparent index (the sprite's top-left pixel).
 */
function cudlik(out: Uint8Array, cudl: Uint8Array, x: number, y: number): void {
  const transparent = cudl[0]!;
  for (let row = 0; row < 17; row++) {
    const dy = y - 8 + row;
    if (dy < 0 || dy >= PANEL_H) continue;
    for (let col = 0; col < 17; col++) {
      const px = cudl[row * 17 + col]!;
      if (px === transparent) continue;
      const dx = x - 8 + col;
      if (dx < 0 || dx >= PANEL_W) continue;
      out[dy * PANEL_W + dx] = px;
    }
  }
}

/**
 * Pruhl (Uovl.pas:382): overlay a source image's non-transparent pixels onto the
 * destination. The transparent index is the pixel at row 394, col 0 of the last
 * scroll frame (Obr[scmax]).
 */
function pruhl(out: Uint8Array, src: Uint8Array, transparent: number): void {
  for (let i = 0; i < out.length; i++) {
    const px = src[i]!;
    if (px !== transparent) out[i] = px;
  }
}

/**
 * KresliOptions (Uovl.pas:461): the options sub-panel — the options background,
 * the highlighted subtitle-mode button, the three slider handles, and (while help
 * is open) the highlighted help button. During the scroll animation the matching
 * scroll frame is overlaid on top (o_sc_up / o_sc_down). The background is relaid
 * out for the port's voices row, and its highlights moved with it (OPTIONS_LAYOUT).
 */
export function composeOptions(
  images: readonly Uint8Array[],
  cudl: Uint8Array,
  st: OptionsState,
): Uint8Array {
  const out = new Uint8Array(PANEL_W * PANEL_H);
  out.set(relaidOptions(images)); // Usek(options,0,394), on the face relaid out for the voices row
  // Subtitle-mode, voice-language and (while help is open) help highlights from optakt.
  // None of them overlaps a slider handle, so drawing them together keeps the original's result.
  for (const b of optionsHighlights(st)) blit(out, images, b);
  // Three slider handles at 17 + 10*tahlo.
  cudlik(out, cudl, 17 + 10 * clampSlider(st.volume.effect), HANDLE_Y.effect);
  cudlik(out, cudl, 17 + 10 * clampSlider(st.volume.voice), HANDLE_Y.voice);
  cudlik(out, cudl, 17 + 10 * clampSlider(st.volume.music), HANDLE_Y.music);
  // Scroll animation: overlay the intermediate frame (Pruhl(scroll)).
  if (st.scrollFrame >= SCROLL_MIN && st.scrollFrame <= SCROLL_MAX) {
    const transparent = images[SCROLL_MAX]![394 * PANEL_W]!;
    pruhl(out, images[st.scrollFrame]!, transparent);
  }
  return out;
}

function clampSlider(i: number): number {
  return Math.max(0, Math.min(12, Math.floor(i)));
}

/** Convert a composed indexed panel to RGBA using the FFP palette. */
export function panelToRgba(indexed: Uint8Array, palette: Uint8Array): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(indexed.length * 4);
  for (let i = 0; i < indexed.length; i++) {
    const c = indexed[i]! * 3;
    rgba[i * 4] = palette[c]!;
    rgba[i * 4 + 1] = palette[c + 1]!;
    rgba[i * 4 + 2] = palette[c + 2]!;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

export { PANEL_W, PANEL_H };
