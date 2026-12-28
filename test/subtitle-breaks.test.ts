import { describe, expect, it } from 'vitest';
import { evenRowStarts, shapedRowStarts, wrapEvenly } from '../src/render/subtitleBreaks.js';

/** Ten a character, ten a space. */
const measure = (words: readonly string[]) => ({ words: words.map((w) => w.length * 10), space: 10 });

describe('subtitle row breaks', () => {
  it('keeps a message that fits on one row', () => {
    expect(wrapEvenly('one two', measure, 70)).toEqual(['one two']);
  });

  it('uses the fewest rows, and evens them out instead of stranding the last word', () => {
    // Greedy breaking would give "aaaa bbbb cccc" / "dddd".
    expect(wrapEvenly('aaaa bbbb cccc dddd', measure, 150)).toEqual(['aaaa bbbb', 'cccc dddd']);
  });

  it('collapses the spaces around a break and keeps every word in order', () => {
    expect(wrapEvenly('aaaa  bbbb cccc ', measure, 90)).toEqual(['aaaa', 'bbbb cccc']);
    expect(wrapEvenly('', measure, 90)).toEqual(['']);
  });

  it('gives a word wider than the row a row of its own', () => {
    expect(wrapEvenly('aa bbbbbbbbbbbb cc', measure, 60)).toEqual(['aa', 'bbbbbbbbbbbb', 'cc']);
    expect(evenRowStarts({ words: [500], space: 10 }, 60)).toEqual([0]);
    // Whatever the rounding: -space + (space + width) can come out above width.
    for (let i = 1; i < 2000; i++) {
      expect(evenRowStarts({ words: [900, 900], space: i * 0.0137 }, 100 + i * 0.317)).toEqual([0, 1]);
    }
  });

  it('gives an answer for a box with no width yet', () => {
    expect(evenRowStarts({ words: [40, 40], space: 5 }, 0)).toEqual([0, 1]);
    expect(evenRowStarts({ words: [], space: 5 }, 100)).toEqual([]);
  });
});

describe('text flowed into the space around the corner buttons', () => {
  const flow = (words: readonly number[]) => shapedRowStarts({ words, space: 5 }, 355, 215, 2);

  it('stands in the narrow part alone when it fits there', () => {
    expect(flow([100, 100])).toEqual({ starts: [0], narrowRows: 1 });
    expect(flow([100, 100, 100, 100])).toEqual({ starts: [0, 2], narrowRows: 2 });
  });

  it('fills wide rows over it when it does not, and uses only the narrow rows it needs', () => {
    // "You can move us up, down, left and / right, and switch between us / whenever you like."
    const words = [36, 36, 54, 22, 32, 57, 34, 35, 52, 36, 62, 82, 21, 91, 37, 41];
    expect(flow(words)).toEqual({ starts: [0, 8, 13], narrowRows: 1 });
  });

  it('takes a word down rather than leave the last one alone', () => {
    expect(flow([60, 60, 60, 60])).toEqual({ starts: [0, 2], narrowRows: 2 });
    // Not when that would only strand the one above.
    expect(flow([100, 100, 100])).toEqual({ starts: [0, 2], narrowRows: 2 });
  });

  it('puts a word wider than the narrow part in a wide row', () => {
    expect(flow([300, 100])).toEqual({ starts: [0, 1], narrowRows: 1 });
    expect(flow([100, 300])).toEqual({ starts: [0, 1], narrowRows: 0 });
    expect(flow([400])).toEqual({ starts: [0], narrowRows: 0 });
  });

  it('never overfills a row, nor uses more narrow rows than there are', () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 500; n++) {
      const words = Array.from({ length: 1 + Math.floor(random() * 30) }, () => 10 + Math.floor(random() * 240));
      const { starts, narrowRows } = flow(words);
      expect(narrowRows).toBeLessThanOrEqual(2);
      starts.forEach((from, r) => {
        const row = words.slice(from, starts[r + 1]);
        expect(row.reduce((a, b) => a + b, 5 * (row.length - 1)))
          .toBeLessThanOrEqual(r < starts.length - narrowRows ? 355 : 215);
      });
    }
  });
});
