/**
 * The geometry a vector subtitle line is built from.
 *
 * Pure by design, and separate for the reason the repo's economy rules give: this is the
 * arithmetic that decides where a subtitle actually appears, and here it costs ~2.5 ms
 * unit tests to pin instead of a ~10 s browser probe. Measuring text needs a DOM (the
 * renderer uses a hidden span), so nothing in this file may touch one — a caller passes a
 * measurement in, which is also what makes the rules testable in `node`.
 *
 * It was extracted while there were still two renderers, each with its own copy of these
 * rules — the fit-to-room shrink twice, the damped-cosine wave twice — which is exactly
 * how they had drifted apart. Where they disagreed, the faithful port of PisStringF
 * (URoom.pas:25572) won. Only one renderer is left, but the rules stay here: this is
 * where they can be tested.
 */

// Subtitle layout constants (URoom.pas:140-161). They live here rather than in
// subtitles.ts so that this module has no imports at all: it is the leaf the renderer
// and the tick logic both measure from, and a cycle through the renderer would make the
// module-evaluation order matter (see AGENTS.md, "the module-evaluation trap").
export const ROWTITLE = 26;
export const BASETITLE = 0;
export const UNDERTITLE = 15;
export const BORDERTITLE = 20;

/**
 * How much larger the vector path draws than the bitmap line it replaces.
 *
 * Applied to the WHOLE vertical geometry — glyph size, row pitch, baseline nudge and wave
 * amplitude — never to a subset. Scaling the font alone would collide: Czech text with
 * diacritics measures 25.0-26.9px tall at SUB_FONT_PX across the four subtitle faces,
 * against a ROWTITLE pitch of 26, so it already fills the row; at 1.2 it measures
 * 30.0-32.3px and stacked lines would overlap by 4-6px.
 *
 * The bitmap path (`draw`, the classic tier) is deliberately untouched: it renders the
 * game's own font at the original's exact geometry and must stay byte-exact. So this
 * scales at render time in the vector path only, and does NOT change ROWTITLE, which the
 * shared tick logic uses to place both.
 */
export const SUB_SCALE = 1.2;
/**
 * What a vector row keeps clear on each side of its box, before the text's own scale.
 *
 * The outline and a little air. It was BORDERTITLE, the 20 px the bitmap wrap keeps, which
 * put lines that fit the room onto two rows for the sake of an empty margin.
 */
export const VECTOR_MARGIN = 6;
/** Native-pixel font size for the vector face. */
export const SUB_FONT_PX = 23 * SUB_SCALE;
/** Nudges the vector baseline to sit where the bitmap line sat. */
export const SUB_BASELINE_OFF = -6 * SUB_SCALE;

/** Wave length in `p` units, and the steps `p` advances per logic tick (PisStringF). */
export const WAVE_LEN = 50;
export const WAVE_PER_TICK = 5;

/**
 * The vector geometry, for renderers that place text from these numbers.
 *
 * One object rather than a scatter of imports, so a renderer cannot pick up half of it.
 * Everything is in native game pixels (the screenW x screenH space the vector path uses).
 */
export const VECTOR_GEOM = Object.freeze({
  /** Row pitch (ROWTITLE), before SUB_SCALE. */
  row: ROWTITLE,
  /** Where the wave starts, below the line's resting row (UNDERTITLE), before SUB_SCALE. */
  under: UNDERTITLE,
  /** The vector path's uniform enlargement over the bitmap geometry. */
  scale: SUB_SCALE,
  /** Font size in native px. */
  fontPx: SUB_FONT_PX,
  /** Nudge that puts the vector baseline where the bitmap line sat. */
  baselineOff: SUB_BASELINE_OFF,
  /** Wave steps per logic tick: `p` advances by this much per tick. */
  wavePerTick: WAVE_PER_TICK,
  /** Wave length in `p` units. */
  waveLen: WAVE_LEN,
});

/**
 * Font size for a line, after fitting it to the room.
 *
 * The renderer shrinks the font rather than wrapping or overflowing — the wrap already
 * happened (`SubtitleWrapper`), and what reaches here is a line that still measures too wide:
 * a single long word.
 *
 * The 8px floor comes from the original vector path and is kept: without it a pathological
 * line collapses to an unreadable size, and shrinking past 8px would not make it fit
 * anyway.
 *
 * @param naturalW width of the text at `SUB_FONT_PX`, measured by the caller
 * @param screenW  the subtitle system's native screen width
 */
export function fitFontPx(naturalW: number, screenW: number): number {
  const maxW = screenW - VECTOR_MARGIN * 2;
  // `>` and not `>=`: a line that fits to the pixel must not be shrunk by a rounding
  // hair. This also covers an unmeasurable line (0 or negative), which cannot exceed a
  // positive budget and so keeps the full size rather than dividing by it.
  if (!(naturalW > maxW)) return SUB_FONT_PX;
  return Math.max(8, (SUB_FONT_PX * maxW) / naturalW);
}

/**
 * One font size for a whole message, from the natural widths of its lines.
 *
 * A wrapped sentence is several `TitleLine`s, and `fitFontPx` applied to each of them
 * independently gives them DIFFERENT sizes: the long line overflows and shrinks, the
 * short remainder does not. That is visible — reported from KUFRIK, where
 * "…nahrát uloženou pozici" rendered noticeably smaller than "klávesou F3." on the row
 * below it.
 *
 * Those rows were broken against the ORIGINAL BITMAP font's metrics (NovyTitulek,
 * URoom.pas:592), which the vector tiers no longer use: a host breaks them in the drawn face
 * (`SubtitleWrapper`). What is left to shrink is a word wider than the room, and the
 * GRANULARITY of the compensation still matters: it belongs to the message, not to the row.
 *
 * The smallest of the per-line fits, because it is the only one that fits every line.
 */
export function fitBlockFontPx(naturalWs: readonly number[], screenW: number): number {
  let px = SUB_FONT_PX;
  for (const w of naturalWs) px = Math.min(px, fitFontPx(w, screenW));
  return px;
}

/**
 * How far through its wave glyph `index` is, at time `cas` (ticks since the line began).
 *
 * `index` is 0-based here; PisStringF's `p = cas*5 - index` counts from 1, so the +1 is
 * folded in. Negative means the glyph has not started yet and must not be drawn at all —
 * that is what makes the line appear letter by letter rather than all at once.
 */
export function wavePhase(cas: number, index: number): number {
  return cas * WAVE_PER_TICK - (index + 1);
}

/**
 * The damped cosine a glyph rides in on, at phase `p` with amplitude `amp`.
 *
 * Zero once the wave is over (`p >= WAVE_LEN`), so a settled line sits exactly on its
 * baseline rather than a rounding error away from it.
 */
export function waveDy(p: number, amp: number): number {
  if (p >= WAVE_LEN) return 0;
  return ((amp * (WAVE_LEN - p)) / WAVE_LEN) * Math.cos((3.5 * Math.PI * p) / WAVE_LEN);
}

/** The longest a row takes to appear, in `p` units: 0.8 s. */
const REVEAL_LEN = 50;

/**
 * How far apart, in `p` units, the glyphs of a `length` long row start their wave when the
 * row is broken wider than the original's could be: one apart as in PisStringF, closer in a
 * row that would otherwise still be spelling itself out while the voice is past it.
 */
export function revealStep(length: number): number {
  return Math.min(1, REVEAL_LEN / Math.max(1, length - 1));
}

/**
 * Where a line's baseline sits, and how far its wave swings.
 *
 * `ys` is the line's row from the tick logic, which the bitmap path draws from too, so it
 * is taken through SUB_SCALE here rather than there — the row pitch and the wave grow
 * with the glyphs, and the faithful path keeps the original's numbers.
 *
 * `baseline` is measured from the TOP of the content box, so it carries the box's own
 * height in it. That is only usable while the text and the box are drawn at the same
 * scale; when they are not, use `lineOffset` and add the box's bottom edge separately
 * (`lineAnchor(ys, h).baseline === h + lineOffset(ys)`, pinned in the tests).
 */
export function lineAnchor(ys: number, screenH: number): { baseline: number; amp: number } {
  const scaled = ys * SUB_SCALE;
  return {
    baseline: scaled + screenH + SUB_BASELINE_OFF,
    amp: VECTOR_GEOM.under * SUB_SCALE - scaled,
  };
}

/**
 * A line's baseline as an offset from the BOTTOM edge of the content box.
 *
 * Negative: the rows sit above the bottom edge, and the further up a line has scrolled
 * the more negative it gets. Split out of `lineAnchor` because the subtitle is no longer
 * necessarily drawn at the content's own scale — the room zooms to fit and the text
 * deliberately does not (see `syncDomSubtitles`) — so the two halves of the old sum have
 * to be scaled by different factors: the bottom edge is a position in the ROOM, and this
 * is a distance in the TEXT.
 */
export function lineOffset(ys: number): number {
  return ys * SUB_SCALE + SUB_BASELINE_OFF;
}

/**
 * How the room's zoom feeds the subtitle's scale: constant on screen, but never bigger
 * than the room it sits in can carry.
 *
 * NOT the final size — `clampTextScale` then holds the result inside a readable band, and
 * is given this same room scale so that its floor cannot undo the cap below.
 *
 * The first half is the point — `stageScale` is the same number in every room, so the
 * text stops changing size as the player walks between rooms (the room's own zoom spans
 * 1.006x to 1.35x in the default fit mode). The second half is what makes that hold in
 * the fit modes that draw a room SMALLER than the stage.
 *
 * The crisp-integer modes ('native', 'x1'..'x4') snap the room down to a whole number of
 * physical pixels, so at dpr 2 an 'x1' room is drawn at 0.5 while the stage sits near
 * 1.65 — the text would be over three times too big for the room it is centred in, and
 * `fitFontPx` would then shrink nearly every line by whatever that particular room's
 * width and that particular sentence's length demanded. The result is text that varies
 * per room AND per line: exactly the symptom this is supposed to remove, reintroduced
 * through the fit. Reported from 'x1'.
 *
 * Capping at the room's own scale is only active where the room IS smaller than the
 * stage, which is the half of those modes that was broken: there the text goes back to
 * scaling with the room, as it did before any of this. Where a crisp mode draws a room
 * BIGGER than the stage ('native' in a small room reaches 3.5x against a stage near
 * 1.65) the cap does nothing and the text keeps the constant stage size — which is
 * wanted, and is the same rule the graded modes get. The graded modes, including the
 * shipped default, never draw a room smaller than the stage, so the cap never fires for
 * them at all. In 'fixed' the two numbers are equal by definition.
 */
export function subtitleScale(stageScale: number, boxScale: number): number {
  return Math.min(stageScale, boxScale);
}

/**
 * The readable band a subtitle is held inside, in CSS pixels.
 *
 * The size otherwise tracks the stage, which tracks the window, and a window's size is
 * not bounded by anything. Measured across plausible displays the rendered `ai` line runs
 * from 23.5 CSS px in a small laptop window to 70 CSS px on an unscaled 4K desktop — a
 * 2.9x spread against a picture designed at 800x600, where 70 px is a line taller than an
 * eighth of the room.
 *
 * Note what this can and cannot do. A CSS pixel is already the DPI-independent unit — it
 * is what `devicePixelRatio` divides out — and there is no true physical unit available:
 * CSS `pt`/`mm`/`in` are fixed multiples of `px` on a screen (1in === 96px by
 * definition), and nothing in a browser reports the display's actual size. So this cannot
 * make the text a constant number of millimetres. What it does is bound the size relative
 * to the game picture, which also narrows the physical spread as a side effect: across
 * the same displays, 5.3-10.9 mm becomes 5.9-9.8 mm. The residue is OS scaling, which is
 * the player's own choice about how big everything on their screen should be.
 *
 * The band is on the FAITHFUL font size; the `ai` tier then draws its own fraction of
 * that (`aiSubScale`), so its line sits proportionally below the band.
 *
 * `let`, for the same reason as `aiSubScale`: it is a look decision and has to be
 * judgeable on screen without a rebuild (`__ff.subPxBand()`).
 */
export let SUB_MIN_PX = 26;
export let SUB_MAX_PX = 40;

/** Set the band (debug hook). Rejects a reversed or non-positive pair. */
export function setSubPxBand(min: number, max: number): void {
  if (!(min > 0) || !(max >= min)) return;
  SUB_MIN_PX = min;
  SUB_MAX_PX = max;
}

/**
 * `textScale`, held so the font size lands inside the band.
 *
 * Applied to the FAITHFUL size — the font, before the `ai` tier's shrink — and
 * deliberately not to the size the player ends up seeing. Clamping the rendered size was
 * tried first, on the reasoning that a readability band should be about what is on the
 * screen, and it is wrong: the shrink is what makes the `ai` tier's subtitle smaller than
 * the faithful one (`aiSubScale`), and pinning BOTH tiers into one band collapses that
 * difference to nothing. It was caught by test-aisubs, whose whole subject is that ratio:
 * it read 1.00 where it must read 0.75. So the band sizes the font and the tier shrink
 * stays a constant factor on top of it.
 *
 * `maxScale` is the room's own scale, and the FLOOR may not raise the text past it. That
 * is not a detail: `subtitleScale` above exists precisely because text bigger than the
 * room does not stay one size — `fitFontPx` then cuts each line down to whatever ITS room
 * and ITS length allow, which is the per-room, per-line variation the cap was added to
 * remove. A floor that ignored the cap put it straight back. Measured at 'x1' on a large
 * retina window, where the cap holds the text at the room's 0.5 and the floor would lift
 * it to 0.942: the same short line came out 26.0px in DRAKAR and 14.0px in MIKRO.
 *
 * So the floor is best-effort by construction, and separately best-effort in practice:
 * `fitFontPx` may still shrink a line below it, and must be allowed to, because a line
 * that does not fit the room is a clipped word. Where the room itself is small there is
 * no size that is both bigger and still inside it.
 *
 * The ceiling has no such caveat. Making a line smaller can never fail to fit.
 *
 * Applied BEFORE the fit budget is computed, so the fit is decided against the size the
 * text will really be drawn at.
 */
export function clampTextScale(textScale: number, maxScale: number): number {
  const ceiling = SUB_MAX_PX / SUB_FONT_PX;
  // A room scale that cannot be read is no cap at all, rather than a cap of zero.
  const room = maxScale > 0 ? maxScale : Infinity;
  const floor = Math.min(SUB_MIN_PX / SUB_FONT_PX, room);
  return Math.min(ceiling, Math.max(floor, textScale));
}

/**
 * The width `fitFontPx` must fit inside, when the text is drawn at a different scale
 * from the content it sits on.
 *
 * `fitFontPx` works in the subtitle's own native units, and its budget is the room's
 * width in those units. While text and room shared a scale that was simply `screenW`.
 * With the text pinned to the stage and the room zoomed to fit, the room is physically
 * `boxScale / textScale` times wider than the text's units say, and a budget of plain
 * `screenW` would shrink long lines that have room to spare — the more so in exactly the
 * small rooms the zoom enlarges most.
 */
export function fitScreenW(screenW: number, boxScale: number, textScale: number): number {
  if (!(textScale > 0)) return screenW;
  return (screenW * boxScale) / textScale;
}

/**
 * The scale a tier's text is drawn at: `clampTextScale`, then the tier's own shrink on top
 * (`aiSubScale`; 1 for a tier without one), so the band never flattens the shrink away.
 *
 * The shrink used to be a `scale()` on the whole subtitle layer. That shrank the layer's
 * WIDTH too, and its clipping box with it, so a line could never reach the room's sides.
 */
export function tierTextScale(textScale: number, boxScale: number, tier: number): number {
  return clampTextScale(textScale, boxScale) * tier;
}

/** The width a row may fill in a `cssW` wide box: `fitFontPx`'s budget, in CSS px. */
export function textBudget(cssW: number, textScale: number): number {
  return cssW - VECTOR_MARGIN * 2 * textScale;
}

/**
 * Outline width for a glyph at `fs`, centred on the path: half of it is outside the glyph.
 *
 * It was 0.16, which is lost on the busy walls the text mostly stands on: over the 72 rooms,
 * the wall behind a line was under 3:1 from the middle of the letters in 51 (Martin, 2026-12-29).
 * This wide it reaches into the next letter, so a renderer draws every outline of a line
 * before any of its letters.
 */
export function strokeWidth(fs: number): number {
  return fs * 0.28;
}

/**
 * The bevel ramp, as offsets from the glyph's own baseline.
 *
 * Anchored to the baseline and NOT to the line box: the canvas builds it with
 * `createLinearGradient(0, gy - fs*0.72, 0, gy + fs*0.1)`, and spreading the same ramp
 * over a CSS line box instead puts the light end above the glyph — which is what made the
 * DOM text look washed out before it was placed this way.
 */
export function bevelSpan(fs: number): { top: number; bottom: number } {
  return { top: -fs * 0.72, bottom: fs * 0.1 };
}

/**
 * The darker end of a speaker's bevel, from its top colour.
 *
 * It was 0.42, which took the little fish's orange down to the brown of the rock behind it.
 */
export function bevelBottomRgb(r: number, g: number, b: number): [number, number, number] {
  return [Math.round(r * 0.78), Math.round(g * 0.78), Math.round(b * 0.78)];
}
