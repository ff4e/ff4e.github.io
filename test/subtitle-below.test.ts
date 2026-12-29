import { describe, expect, it } from 'vitest';
import { depthBelow, liftOffEdge, rowsBelow, shiftBelow, spaceOverUndo } from '../src/app/subtitleBelow.js';
import { tabletSubtitleLineY } from '../src/app/tabletSubtitleLayout.js';
import { ROWTITLE, VECTOR_GEOM, strokeWidth } from '../src/render/subtitleGeom.js';

const EDGE = 500, BOX = 35;
/** The resting rows of `n` lines, oldest first. */
const resting = (n: number): number[] => Array.from({ length: n }, (_, i) => -ROWTITLE * (n - i));

/** Where each of `n` rows is drawn, its outline included, with `space` px under a room ending at EDGE. */
function placed(n: number, space: number, scale = 1, box = BOX): { top: number; bottom: number }[] {
  const below = rowsBelow(space, scale, box);
  const depth = depthBelow(0, resting(n), below.fits);
  const stroke = strokeWidth(VECTOR_GEOM.fontPx * scale);
  return resting(n).map((cilys) => {
    const y = tabletSubtitleLineY(EDGE, cilys, scale, box, stroke) + shiftBelow(cilys, depth, below);
    return { top: y - stroke / 2, bottom: y + box + stroke / 2 };
  });
}

describe('subtitles under the room', () => {
  it('never puts a row across the edge, nor past the space there is', () => {
    for (const scale of [0.7, 1, 1.4]) {
      for (let space = 0; space <= 300; space += 7) {
        for (let n = 1; n <= 5; n++) {
          for (const r of placed(n, space, scale, BOX * scale)) {
            expect(r.bottom <= EDGE + 1e-6 || r.top >= EDGE - 1e-6).toBe(true);
            expect(r.bottom).toBeLessThanOrEqual(EDGE + Math.max(0, space) + 1e-6);
          }
        }
      }
    }
  });

  it('uses the space from the top, and puts only what does not fit on the wall', () => {
    const under = (n: number, space: number): number => placed(n, space).filter((r) => r.top >= EDGE - 1e-6).length;
    expect([1, 2, 3].map((n) => under(n, 80))).toEqual([1, 2, 2]);
    expect(under(3, 30)).toBe(0);
    expect(placed(1, 200)[0]!.top).toBeCloseTo(placed(2, 200)[0]!.top, 9);
  });

  it('keeps the rows where they are when an old one goes away', () => {
    const three = depthBelow(0, resting(3), 5);
    expect(three).toBe(3);
    expect(depthBelow(three, resting(1), 5)).toBe(3);
    expect(depthBelow(three, resting(1), 2)).toBe(2);
  });

  it('stops above an Undo that stands under the room, and ignores one beside it', () => {
    const game = { left: 100, right: 700, top: 0, bottom: 500 };
    expect(spaceOverUndo(200, game, { left: 650, right: 706, top: 600, bottom: 656 })).toBe(92);
    expect(spaceOverUndo(200, game, { left: 710, right: 766, top: 600, bottom: 656 })).toBe(200);
    expect(spaceOverUndo(200, game, { left: 0, right: 0, top: 0, bottom: 0 })).toBe(200);
    expect(spaceOverUndo(200, game)).toBe(200);
  });
});

describe('phone captions at the room edge', () => {
  const rows = [{ top: 300, bottom: 323 }, { top: 323, bottom: 346 }, { top: 346, bottom: 369 }];

  it('ends a row that would lie across the edge on it', () => {
    expect(liftOffEdge(rows, 330, 0)).toBe(16);
    expect(liftOffEdge(rows, 323, 0)).toBe(0);
    expect(liftOffEdge(rows, 200, 0)).toBe(0);
  });

  it('keeps its lift while no row is across, and drops it once it is no help', () => {
    expect(liftOffEdge(rows.slice(2), 330, 16)).toBe(16);
    expect(liftOffEdge(rows, 340, 16)).toBe(6);
    expect(liftOffEdge(rows, 300, 16)).toBe(0);
  });
});
