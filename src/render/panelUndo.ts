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
 * U and N exist nowhere in the buttons' lettering. U comes from MUSIC on the Options
 * face, N from the normal panel's stone corner, where OPTIONS runs uphill. Both are
 * lifted off the stone and laid down in the buttons' ink: on a canvas in the AI tier
 * (panelAi.ts), and by palette in the 256-colour face (`undoInk`) — N from its own art,
 * U from the AI tier's, sampled down once (`U_INK`), as MUSIC's 1998 U is too ragged.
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
const D_X = 24;
const O_X = 35;
const DASH_X = 48;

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

/** MUSIC on the Options face (hud.ts OPTIONS_IMG, not imported: hud.ts imports this module). */
export const UNDO_U = { img: 4, x: 32, w: 10 } as const;
/**
 * The corner is the same in every button state, so use orange (image 1) for all of them.
 * Turn OPTIONS clockwise about N's centre, then crop relative to that centre, just clear
 * of O and S. All distances are in panel pixels, including the AI art's quarter pixels.
 */
export const UNDO_N = {
  img: 1, cx: 143.6, cy: 344.6, angle: 69.1 * Math.PI / 180,
  left: -4.25, top: -5.25, w: 8.25, h: 11, right: 25.3, lean: 0.25, grow: 1.1, bold: 0.5,
} as const;
const LETTER_TOP = UNDO_TOP + 5; // D's and O's top row, 305
const LETTER_H = 9;
/** N stands a row taller than the others, on the same baseline. */
const N_H = 10;

/**
 * How much of a label pixel is letter, 0..1, from how blue it is: the labels are blue on
 * grey stone with a white glow, so blueness picks the letter out and leaves stone and glow.
 */
export function letterCover(r: number, g: number, b: number): number {
  return Math.max(0, Math.min(1, (b - (r + g) / 2 - 45) / 55));
}

/** The corner's lettering is dark on pale stone; exclude the blue water beside it. */
export function cornerCover(r: number, g: number, b: number): number {
  return b > r + 60 ? 0 : Math.max(0, Math.min(1, (90 - (r + g + b) / 3) / 50));
}

/**
 * The 256-colour face's U, as ink coverage 0..f per pixel from column U_INK_X on D's nine
 * rows. MUSIC's own U is ten rows of blue label with a glow, and no cut of it into nine rows
 * reads as anything but ragged at this size, so this is that same U as the AI tier draws it
 * (`panelAi.ts` `letters`: image 4 columns 32..41, scaled onto D's rows and leaned), sampled
 * back down 4×4 per pixel from public/enhanced-ai/_panel/img04.webp. Regenerate it the same
 * way if UNDO_U or the AI tier's U placement moves.
 */
const U_INK_X = 4;
const U_INK: readonly string[] = [
  '00069502bea',
  '008ff605ff9',
  '00dfe206ff4',
  '03ffa008ff0',
  '09ff600cfb0',
  '0eff305ff60',
  '1ffe03df800',
  '0fffcef8000',
  '06dfea30000',
];

type Cell = [offset: number, cover: number];
let ink: { images: readonly Uint8Array[]; palette: Uint8Array; cells: Cell[] } | undefined;

function letterCells(images: readonly Uint8Array[], palette: Uint8Array): Cell[] {
  const cells: Cell[] = [];
  for (const [y, row] of U_INK.entries()) {
    for (let x = 0; x < row.length; x++) {
      const c = parseInt(row[x]!, 16) / 15;
      if (c) cells.push([(LETTER_TOP + y) * PANEL_W + U_INK_X + x, c]);
    }
  }
  const n = UNDO_N;
  const src = images[n.img]!;
  // The original N stops just short of the upscaled one's tips. Trim a little stone
  // at both ends or its feet fade out a row above D's.
  const trim = 0.75;
  const scale = N_H / (n.h - 2 * trim);
  const cos = Math.cos(n.angle), sin = Math.sin(n.angle);
  const left = n.right - n.w * scale - n.lean * N_H;
  // At nine rows high a single sample can miss a stroke. Trace a 4×4 grid per pixel
  // back through the lean, scale and rotation, so we only resample the stone once.
  function sample(x: number, y: number): number {
    return Math.max(stone(x, y), stone(x - n.bold, y));
  }
  function stone(x: number, y: number): number {
    const dx = x - left - n.lean * (N_H - y);
    if (dx < 0 || dx >= n.w * scale) return 0;
    const rx = n.left + dx / scale, ry = n.top + trim + y / scale;
    const sx = Math.floor(n.cx + cos * rx + sin * ry);
    const sy = Math.floor(n.cy - sin * rx + cos * ry);
    const i = src[sy * PANEL_W + sx]! * 3;
    return cornerCover(palette[i]!, palette[i + 1]!, palette[i + 2]!);
  }
  for (let y = 0; y < N_H; y++) {
    for (let x = Math.floor(left); x < n.right + n.bold; x++) {
      let cover = 0;
      for (let j = 0; j < 4; j++) {
        for (let k = 0; k < 4; k++) {
          cover += sample(x + (k + 0.5) / 4, y + (j + 0.5) / 4);
        }
      }
      if (cover) cells.push([(LETTER_TOP + LETTER_H - N_H + y) * PANEL_W + x, cover / 16]);
    }
  }
  return cells;
}

/**
 * Lay U and N on a composed indexed panel, recoloured from their stone faces into the
 * buttons' ink: each letter pixel becomes the palette colour nearest the button under it
 * darkened by how much of it is letter, which is how ALTAR's own button lettering is
 * edged — black at the core, the button's darker shades around it.
 */
export function undoInk(out: Uint8Array, images: readonly Uint8Array[], palette: Uint8Array): void {
  if (ink?.images !== images || ink.palette !== palette) ink = { images, palette, cells: letterCells(images, palette) };
  for (const [di, c] of ink.cells) {
    const k = out[di]! * 3;
    const f = 1 - c;
    out[di] = nearest(palette, palette[k]! * f, palette[k + 1]! * f, palette[k + 2]! * f);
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
