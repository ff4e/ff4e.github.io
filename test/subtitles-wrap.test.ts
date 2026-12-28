/**
 * Subtitle word-wrap (NovyTitulek, URoom.pas:592): every wrapped line must fit within
 * `roomWidth - 2*bordertitle`, so a centered line never spills past the room edges. The
 * old port only stripped ONE trailing word without re-checking, so multi-word lines in
 * narrow rooms stayed too wide and ran off the left edge — this is the regression guard.
 */
import { afterEach, describe, it, expect } from 'vitest';
import { SubtitleSystem, setSubtitleWrapper } from '../src/render/subtitles.js';
import type { FontData } from '../src/render/font.js';
import type { FfrPaletteEntry } from '../src/data/ffr.js';

const BORDERTITLE = 20;

/** A fake font: every non-space glyph is 10px wide, a space 8px. */
const fakeFont = {
  coltab: new Map(),
  coltab2: new Map(),
  textWidth: (s: string) => [...s].reduce((w, c) => w + (c === ' ' ? 8 : 10), 0),
} as unknown as FontData;

const palette: FfrPaletteEntry[] = Array.from({ length: 256 }, () => ({ r: 0, g: 0, b: 0 }));

interface Line {
  obsah: string;
  xs: number;
}

function lines(sub: SubtitleSystem): Line[] {
  return (sub as unknown as { titles: Line[] }).titles;
}

describe('subtitle word-wrap fits the room width', () => {
  it('wraps a multi-word line in a narrow room so every line fits (and stays centred)', () => {
    const screenW = 140; // maxW = 100 -> ~10 chars per line
    const maxW = screenW - BORDERTITLE * 2;
    const sub = new SubtitleSystem(fakeFont, palette, 9, screenW, 100);

    // 4 four-letter words = 184px total; the old code emitted "aaaa bbbb cccc" (136px).
    sub.newSubtitle('aaaa bbbb cccc dddd', 'a', 0);

    const ls = lines(sub);
    expect(ls.length).toBeGreaterThan(1); // it actually wrapped
    for (const l of ls) {
      expect(fakeFont.textWidth(l.obsah)).toBeLessThanOrEqual(maxW); // no line overflows
      expect(l.xs).toBeGreaterThanOrEqual(0); // centred line starts on-screen (never off the left)
    }
    // The words are preserved in order across the wrap.
    expect(ls.map((l) => l.obsah).join(' ')).toBe('aaaa bbbb cccc dddd');
  });

  it('keeps a line that already fits on a single line', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('short line', 'a', 0);
    expect(lines(sub).length).toBe(1);
    expect(lines(sub)[0]!.obsah).toBe('short line');
  });
});

/**
 * A wrapped sentence is several lines, and the vector renderer has to know which lines
 * came from one `newSubtitle` call so it can size them together (see `fitBlockFontPx`).
 * That is the only reason `block` exists — the original never needed it, because the
 * bitmap path draws every line at the same size.
 */
describe('id: which row is which', () => {
  // The DOM renderer keeps one element per row and recognises the row again next frame.
  // It used to do that by (startcount, speaker, text), which is not an identity — two
  // rows can agree on all three, and the renderer then drew one element where the engine
  // had two rows, losing one.
  it('gives every row a distinct id, even when two rows are identical', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('same line', 'M', 7);
    sub.newSubtitle('same line', 'M', 7); // same tick, same speaker, same text
    const ls = sub.debugLines();
    expect(ls).toHaveLength(2);
    expect(ls[0]!.id).not.toBe(ls[1]!.id);
  });

  // Not reset by `clear()`: an id that can come round again is not an identity, and the
  // renderer would match a fresh row against the element of a dead one.
  it('never reuses an id after a clear', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('a line', 'M', 0);
    const first = sub.debugLines()[0]!.id;
    sub.clear();
    sub.newSubtitle('a line', 'M', 0);
    expect(sub.debugLines()[0]!.id).not.toBe(first);
  });

  // An undo that carries a room's lines restarts `count` at 0; the line must keep its age
  // and its remaining life, measured on the new clock.
  it('keeps a line its age and remaining life when rebased onto a restarted clock', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('a line', 'M', 1000);
    for (let c = 1001; c <= 1010; c++) sub.tick(c);
    const id = sub.debugLines()[0]!.id;
    sub.rebase(1010);
    expect(sub.debugLines()[0]).toMatchObject({ id, startcount: -10 });
    let lasted = 0;
    while (sub.active && lasted < 1000) sub.tick(++lasted);
    const fresh = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    fresh.newSubtitle('a line', 'M', 0);
    let whole = 0;
    while (fresh.active && whole < 1000) fresh.tick(++whole);
    expect(lasted).toBe(whole - 10);
  });

  it('keeps only the lines whose voice is still sounding, and unvoiced ones', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('fish', 'M', 0, 1);
    sub.newSubtitle('band', 'A', 0, 132);
    sub.newSubtitle('debug', 'A', 0);
    sub.retain((prior) => prior === 132);
    expect(sub.debugLines().map((l) => l.obsah)).toEqual(['band', 'debug']);
  });
});

describe('block: which lines are one message', () => {
  it('tags every line of a wrapped sentence with the same block', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 9, 140, 100);
    sub.newSubtitle('aaaa bbbb cccc dddd', 'a', 0);
    const ls = sub.debugLines();
    expect(ls.length).toBeGreaterThan(1); // it wrapped, so there is something to group
    expect(new Set(ls.map((l) => l.block)).size).toBe(1);
  });

  // The reason a `startcount`+speaker key is not enough: two calls CAN land on the same
  // tick with the same colour code (a scripted line while `talk()` fires, or the
  // `pushSubtitle` debug hook), and merging them would size one sentence to another's
  // longest row.
  it('separates two messages sent on the same tick by the same speaker', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('first line', 'M', 7);
    sub.newSubtitle('second line', 'M', 7);
    const ls = sub.debugLines();
    expect(ls).toHaveLength(2);
    expect(ls[0]!.block).not.toBe(ls[1]!.block);
  });
});

describe('a host that breaks the rows itself', () => {
  afterEach(() => setSubtitleWrapper(null));

  const TEXT = 'aaaa bbbb cccc dddd eeee ffff gggg';
  /** How many ticks `sub` still shows anything. */
  const life = (sub: SubtitleSystem): number => {
    let c = 0;
    while (sub.active && c < 1000) sub.tick(++c);
    return c;
  };
  const narrow = (): SubtitleSystem => new SubtitleSystem(fakeFont, palette, 9, 140, 100);

  it('shows its rows as one message, for as long as the original would have', () => {
    const original = narrow();
    original.newSubtitle(TEXT, 'M', 0);
    expect(original.debugLines().length).toBeGreaterThan(2);
    setSubtitleWrapper(() => [TEXT]);
    const sub = narrow();
    sub.newSubtitle(TEXT, 'M', 0);
    expect(sub.debugLines().map((l) => l.obsah)).toEqual([TEXT]);
    // Rows leave one a tick, so the last of several is a few ticks behind a single one.
    expect(Math.abs(life(sub) - life(original))).toBeLessThan(5);
  });

  it('breaks the lines on screen again, at the same age and with the same time left', () => {
    let rows: string[] | null = [TEXT];
    setSubtitleWrapper(() => rows);
    const sub = narrow();
    sub.newSubtitle(TEXT, 'M', 0);
    sub.newSubtitle('last', 'V', 5, 132);
    for (let c = 6; c <= 20; c++) sub.tick(c);
    rows = null; // e.g. switched to the bitmap font
    sub.rewrap();
    const ls = lines(sub);
    expect(ls.map((l) => l.obsah).join(' ')).toBe(`${TEXT} last`);
    expect(ls.every((l) => l.xs >= 0)).toBe(true);
    const shown = sub.debugLines();
    expect(new Set(shown.map((l) => l.block)).size).toBe(2);
    expect([shown[0]!.startcount, shown.at(-1)!.startcount]).toEqual([0, 5]);
    expect(shown.map((l) => l.ys)).toEqual(shown.map((_, i) => -26 * (shown.length - i)));
    sub.retain((prior) => prior === 1);
    expect(sub.debugLines().some((l) => l.obsah === 'last')).toBe(false); // kept its voice
  });
});

/**
 * `vectorAnimating` is what holds the render loop off the idle throttle while a line is
 * still moving (framePacing.ts) — so the interesting edge is the FALSE case: a line that
 * has settled and parked is still on screen, and the loop must be allowed to throttle
 * again. Nothing else asserts that; the probes only ever catch the true case, because
 * they sample while a line waves in.
 *
 * This test used to live in `subtitles-vector.test.ts`, which was deleted whole with the
 * canvas renderer. `vectorAnimating` was not part of that renderer and survived it.
 */
describe('vectorAnimating drives the idle throttle', () => {
  it('reports whether anything is still moving', () => {
    const sub = new SubtitleSystem(fakeFont, palette, 40, 600, 100);
    sub.newSubtitle('Careful', 'M', 0);
    expect(sub.vectorAnimating(0)).toBe(true); // wave just started
    for (let c = 1; c <= 30; c++) sub.tick(c);
    expect(sub.vectorAnimating(30)).toBe(false); // settled and parked
    expect(sub.active).toBe(true); // …but still on screen
  });
});
