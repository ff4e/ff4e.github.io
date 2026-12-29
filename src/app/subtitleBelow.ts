/**
 * Subtitles under the room rather than on its wall, where the window leaves space there.
 *
 * Rows are numbered from the newest (0) up. The newest `depth` of them stand below the room's
 * bottom edge and the rest on the wall above it, each whole on its own side: a row half on the
 * room and half off it reads worse than either.
 *
 * The first row starts right under the room, and a newer one goes under it for as long as
 * there is space, so what is being read does not move; after that the rows are pushed up, and
 * back onto the room, as they always were.
 *
 * Pure and DOM-free: the browser's layer (subtitleDom.ts) and the native one
 * (native/js/subtitleLayout.ts) both place their rows with it.
 */
import { BASETITLE, ROWTITLE, VECTOR_GEOM, strokeWidth } from '../render/subtitleGeom.js';

/** The engine drops its oldest row when a sixth comes in (MINYTITLE), so more space than this is no use. */
const MAX_ROWS = 5;

export interface BelowRows {
  /** How many rows fit under the room. */
  readonly fits: number;
  /** The distance from one row to the next. */
  readonly pitch: number;
  /** Extra distance at the room's edge: a row's box and outline are taller than the pitch. */
  readonly gap: number;
  /** The height they need under the room, 0 when none fits. */
  readonly height: number;
}

/** The rows that fit in `space` px under the room, for a font whose line box is `boxHeight` tall. */
export function rowsBelow(space: number, textScale: number, boxHeight: number): BelowRows {
  const pitch = VECTOR_GEOM.row * VECTOR_GEOM.scale * textScale;
  const gap = Math.max(0, boxHeight + strokeWidth(VECTOR_GEOM.fontPx * textScale) - pitch);
  const fits = Math.max(0, Math.min(MAX_ROWS, Math.floor((space - gap) / pitch)));
  return { fits, pitch, gap, height: fits > 0 ? gap + fits * pitch : 0 };
}

/** A resting row's number, counted up from the newest, from its engine row (`cilys`). */
const rowIndex = (cilys: number): number => Math.round((BASETITLE - ROWTITLE - cilys) / ROWTITLE);

/**
 * How many rows stand below the room now. `depth` is the last answer (0 for a new layer): it
 * never shrinks while a line is up, so nothing moves when an old one goes away.
 */
export function depthBelow(depth: number, cilys: readonly number[], fits: number): number {
  return Math.min(fits, Math.max(depth, ...cilys.map((c) => rowIndex(c) + 1)));
}

/** How far down a row moves from where it would stand with the newest row on the room's edge. */
export function shiftBelow(cilys: number, depth: number, { pitch, gap }: BelowRows): number {
  return depth * pitch + (rowIndex(cilys) < depth ? gap : 0);
}

type Bounds = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>;

/** The space under a tablet's game that is not beside Undo, which stands in the corner there. */
export function spaceOverUndo(space: number, game: Bounds, undo?: Bounds): number {
  if (!undo || undo.left >= undo.right || undo.right <= game.left || undo.left >= game.right ||
    undo.top < game.bottom) return space;
  return Math.min(space, undo.top - 8 - game.bottom);
}

/**
 * How far to raise a phone's captions, which stand on the screen and not on the room, for no
 * row to lie across the room's bottom `edge`: the row that would ends on it instead.
 *
 * `rows` are where they stand unraised. The last answer, `lift`, is kept while it still does,
 * so captions do not slide back down when a line goes away.
 */
export function liftOffEdge(rows: readonly { top: number; bottom: number }[], edge: number, lift: number): number {
  const across = (by: number) => rows.find((r) => r.top - by < edge - 1 && r.bottom - by > edge + 1);
  if (!across(lift)) return lift;
  const row = across(0);
  return row ? row.bottom - edge : 0;
}
