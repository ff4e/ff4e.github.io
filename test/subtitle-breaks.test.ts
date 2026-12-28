import { describe, expect, it } from 'vitest';
import { evenRowStarts, filledRowStarts, rowStarts, wrapEvenly } from '../src/render/subtitleBreaks.js';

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
  });

  it('narrows the rows counted from the bottom, whatever the number of rows', () => {
    const between = (fromBottom: number): number => (fromBottom < 2 ? 100 : 200);
    // 40 + 10 + 40 fits a narrow row; the third row up may hold four words.
    const starts = rowStarts({ words: new Array<number>(7).fill(40), space: 10 }, between)!;
    expect(starts).toEqual([0, 3, 5]);
    // One short message stays between the buttons.
    expect(rowStarts({ words: [40, 40], space: 10 }, between)).toEqual([0]);
  });

  it('says so when a word can only land in a row too narrow for it', () => {
    const between = (fromBottom: number): number => (fromBottom < 2 ? 100 : 200);
    expect(rowStarts({ words: [40, 150], space: 10 }, between)).toBeNull();
    // Far enough up, the same word has a full row.
    expect(rowStarts({ words: [150, 60, 60], space: 10 }, between)).toEqual([0, 1, 2]);
  });
});

describe('rows filled one after another, over a narrow bottom', () => {
  const between = (fromBottom: number): number => (fromBottom < 2 ? 215 : 355);
  const rows = (words: readonly number[], widthAt = between): number[] | null => filledRowStarts({ words, space: 5 }, widthAt);

  it('fills each row before the next, where evening them out left three stubs', () => {
    // "Stop your screaming / and help me get out / of here.", in its real widths.
    const words = [42, 41, 99, 35, 41, 28, 32, 32, 24, 47];
    expect(rowStarts({ words, space: 5 }, between)).toEqual([0, 3, 6]);
    expect(rows(words)).toEqual([0, 3, 8]);
  });

  it('takes a word down rather than leave the last one alone', () => {
    // 60+60+60 would fill the first row and strand the fourth.
    expect(rows([60, 60, 60, 60])).toEqual([0, 2]);
    // Not when that would only strand the one above.
    expect(rows([100, 100, 100])).toEqual([0, 2]);
  });

  it('widens the upper rows only as far as the number of rows needs', () => {
    const words = new Array<number>(12).fill(60); // three a narrow row, five a wide one
    const starts = rows(words)!;
    expect(starts).toHaveLength(rowStarts({ words, space: 5 }, between)!.length);
    expect(starts).toEqual([0, 3, 6, 9]);
    expect(rows(new Array<number>(14).fill(60))).toEqual([0, 4, 8, 11]);
  });

  it('never takes more rows than the fewest, nor overfills one', () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 500; n++) {
      const words = Array.from({ length: 1 + Math.floor(random() * 30) }, () => 10 + Math.floor(random() * 150));
      const starts = rows(words)!;
      expect(starts).toHaveLength(rowStarts({ words, space: 5 }, between)!.length);
      starts.forEach((from, r) => {
        const row = words.slice(from, starts[r + 1]);
        expect(row.reduce((a, b) => a + b, 5 * (row.length - 1))).toBeLessThanOrEqual(between(starts.length - 1 - r));
      });
    }
  });
});
