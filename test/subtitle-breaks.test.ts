import { describe, expect, it } from 'vitest';
import { evenRowStarts, rowStarts, wrapEvenly } from '../src/render/subtitleBreaks.js';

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
