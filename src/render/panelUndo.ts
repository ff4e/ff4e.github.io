/**
 * ── UNDO -: the port's button on the control panel ───────────────────────────
 * The 1998 game has no undo, so its panel has no button for it. The port's undo had a
 * key (`-`) and a touch-bar button, and nothing on the desktop panel said either existed.
 * This adds one more step to the panel's staircase of buttons, above SAVE F2 and shorter
 * than it, in the water left of the little fish's K arrow, labelled the way the others
 * are: the verb, then its key.
 *
 * Like the Options face's VOICES row (hud.ts), it is built out of ALTAR's own pixels by
 * rectangle copies, taken from the image of the button's colour state so the grey, orange
 * and lit variants come for free:
 *
 *  - the body is SAVE F2's band (rows 318..335) moved up one band, so its outline, shading
 *    and the water line under it are SAVE's; its lettering is covered with plain button
 *    taken from the gaps between the words of SAVE F2 and LOAD F3;
 *  - its slanted right end is SAVE's, moved in by UNDO_SHORTER and cut one row at a time
 *    along the slant (`cutAt`), so it carries no more of SAVE's water than the slant's own
 *    edge and stops short of the K arrow, which slants the same way;
 *  - D is LOAD's, O is ABORT's, and the key's dash is the shaft of RESTART's arrow.
 *
 * U and N exist nowhere in the panel's lettering, so they are the one hand-drawn part:
 * brush strokes (UNDO_STROKES) laid on the copied button. The faithful 256-colour face
 * rasterises them into the panel's palette (`undoInk`); the AI tier strokes the same paths
 * at its own scale (panelAi.ts), so the two tiers draw the same letters.
 */
import { PANEL_W } from '../data/ffp.js';
import type { Blit } from './hud.js';

/** The panel's region index for undo: the touch bar's (keyTables.ts TOUCH_REGIONS.undo). */
export const OBLUNDO = 24;

/** The button's band: SAVE's (318..335), one band higher. */
export const UNDO_TOP = 300;
export const UNDO_BOTTOM = 317;
const SAVE_TOP = 318;
const LOAD_TOP = 336;
const ABORT_TOP = 354;
const RESTART_TOP = 372;

/** How much shorter than SAVE F2 the button is: one step of the staircase. */
export const UNDO_SHORTER = 10;

/** Its hit rectangle [2, x1, y1, x2, y2], the shape of SAVE's (hud.ts OBLMYSI[12]). */
export const UNDO_REGION: readonly number[] = [2, 0, UNDO_TOP, 59 - UNDO_SHORTER, UNDO_BOTTOM];

/** Where SAVE's right end begins, just past F2 in both tiers' art. */
const RIGHT_END_X = 66;
/** The body: SAVE's band left of that, and two columns more for the right end to fade over. */
const BODY_W = RIGHT_END_X - UNDO_SHORTER + 2;

/**
 * Plain button to cover SAVE F2's lettering with: [band top, source x, width], each taken
 * over the lettering's rows only, so the outline and shading stay SAVE's.
 */
const PLAIN: readonly (readonly [number, number, number])[] = [
  [SAVE_TOP, 42, 8], // between SAVE and F2
  [LOAD_TOP, 47, 10], // between LOAD and F3
];
/** The lettering's rows, relative to a band's top: 321..332 on SAVE. */
const TEXT_ROW = 3;
const TEXT_H = 12;

/**
 * The last column of SAVE's right end to copy on source row y: a pixel past the slant's
 * outer edge, which runs from x 68 at row 319 to x 80 at row 335 in both tiers' art.
 */
function cutAt(y: number): number {
  return Math.floor(69.5 + 0.72 * (y + 0.5 - 319));
}

/** Where D, O and the dash go. */
const D_X = 26;
const O_X = 37;
const DASH_X = 51;

const S = 1; // soft edge for the AI tier, in panel pixels (hud.ts SOFT_EDGE is the Options face's)

/** The copies for one colour state, in drawing order. */
export function undoButtonBlits(img: number): Blit[] {
  const dy = UNDO_TOP - SAVE_TOP;
  const out: Blit[] = [[img, 0, SAVE_TOP, BODY_W, UNDO_BOTTOM - UNDO_TOP + 1, 0, UNDO_TOP]];
  // Plain button over S A V E F 2, alternating its two sources so no strip repeats twice running.
  for (let x = 4, i = 0; x < BODY_W; i++) {
    const [top, sx, w] = PLAIN[i % PLAIN.length]!;
    const cw = Math.min(w, BODY_W - x);
    out.push([img, sx, top + TEXT_ROW, cw, TEXT_H, x, UNDO_TOP + TEXT_ROW, { l: S, r: S }]);
    x += cw;
  }
  for (let y = SAVE_TOP; y <= SAVE_TOP + UNDO_BOTTOM - UNDO_TOP; y++) {
    out.push([img, RIGHT_END_X, y, cutAt(y) - RIGHT_END_X + 1, 1, RIGHT_END_X - UNDO_SHORTER, y + dy, { l: S, r: S }]);
  }
  // D (LOAD) and O (ABORT), their lettering rows 341..349 and 358..366 put on 304..312.
  out.push([img, 34, LOAD_TOP + 2, 13, 14, D_X, UNDO_TOP + 2, { t: S, r: S, b: S, l: S }]);
  out.push([img, 26, ABORT_TOP + 3, 10, 11, O_X, UNDO_TOP + 3, { t: S, r: S, b: S, l: S }]);
  // The dash: the middle of RESTART's arrow shaft (rows 380..382), at the lettering's middle.
  out.push([img, 85, RESTART_TOP + 8, 8, 3, DASH_X, UNDO_TOP + 7, { t: S, r: S, b: S, l: S }]);
  return out;
}

/**
 * U and N as brush strokes, in panel coordinates: polylines of [x, y] centre points, drawn
 * UNDO_STROKE_R thick either side. Slanted like the lettering they sit beside.
 */
const BASE = 311.7;
const CAP = 305.4;
const SLANT = 0.5;
const at = (x: number, y: number): [number, number] => [x + SLANT * (BASE - y), y];
export const UNDO_STROKE_R = 1.15;
export const UNDO_STROKES: readonly (readonly [number, number][])[] = [
  // U
  [at(8, CAP), at(8, 309.4), at(8.7, 310.8), at(10.2, BASE), at(12, BASE), at(13.4, 310.8), at(14, 309.4), at(14, CAP)],
  // N
  [at(17.6, BASE), at(17.6, CAP), at(23.4, BASE), at(23.4, CAP)],
];

/** Fraction of panel pixel (px, py) the strokes cover, from a 4x4 grid of samples. */
function coverage(px: number, py: number): number {
  const r2 = UNDO_STROKE_R * UNDO_STROKE_R;
  let hit = 0;
  for (let sy = 0; sy < 4; sy++) {
    for (let sx = 0; sx < 4; sx++) {
      const x = px + (sx + 0.5) / 4;
      const y = py + (sy + 0.5) / 4;
      if (UNDO_STROKES.some((line) => nearLine(line, x, y, r2))) hit++;
    }
  }
  return hit / 16;
}

function nearLine(line: readonly [number, number][], x: number, y: number, r2: number): boolean {
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const [bx, by] = line[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const ex = ax + t * dx - x;
    const ey = ay + t * dy - y;
    if (ex * ex + ey * ey <= r2) return true;
  }
  return false;
}

/** [panel offset, coverage] of every pixel the strokes touch. Fixed, so computed once. */
let inkCells: readonly (readonly [number, number])[] | null = null;
function cells(): readonly (readonly [number, number])[] {
  if (inkCells) return inkCells;
  const out: [number, number][] = [];
  for (let y = UNDO_TOP; y <= UNDO_BOTTOM; y++) {
    for (let x = 0; x < BODY_W; x++) {
      const c = coverage(x, y);
      if (c > 0) out.push([y * PANEL_W + x, c]);
    }
  }
  inkCells = out;
  return out;
}

/**
 * Lay U and N on a composed indexed panel: each pixel the strokes touch becomes the palette
 * colour nearest to the button under it darkened by their coverage, which is how ALTAR's own
 * letters are edged — black at the core, the button's darker shades around it.
 */
export function undoInk(out: Uint8Array, palette: Uint8Array): void {
  for (const [i, c] of cells()) {
    const k = out[i]! * 3;
    const f = 1 - Math.min(1, c * 1.25);
    out[i] = nearest(palette, palette[k]! * f, palette[k + 1]! * f, palette[k + 2]! * f);
  }
}

function nearest(palette: Uint8Array, r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < 256; i++) {
    const dr = palette[i * 3]! - r;
    const dg = palette[i * 3 + 1]! - g;
    const db = palette[i * 3 + 2]! - b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
