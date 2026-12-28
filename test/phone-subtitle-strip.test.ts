import { describe, expect, it } from 'vitest';
import { phoneMessageRows, type PhoneSubtitleStrip } from '../src/app/phoneSubtitleLayout.js';

/** A 393 px wide phone: two 30 px rows stand beside the buttons. */
const strip: PhoneSubtitleStrip = { full: 357, narrow: 217, bottom: 20, beside: 60 };
const widths = (...words: number[]) => ({ words, space: 5 });

describe('a phone message beside the corner buttons', () => {
  it('stands between them when it fits there on one row', () => {
    expect(phoneMessageRows(widths(100, 100), strip, 0)).toEqual({ starts: [0], above: false });
  });

  it('stands between them on more rows when it does not', () => {
    expect(phoneMessageRows(widths(100, 100, 100), strip, 0)).toEqual({ starts: [0, 2], above: false });
  });

  it('stays above them with a word that would not pass between', () => {
    expect(phoneMessageRows(widths(300, 300), strip, 0)).toEqual({ starts: [0, 1], above: true });
  });

  it('has the full width once newer messages have pushed it past them', () => {
    expect(phoneMessageRows(widths(100, 100, 100), strip, 64)).toEqual({ starts: [0], above: false });
  });
});
