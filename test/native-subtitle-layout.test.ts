import { describe, expect, it } from 'vitest';
import { SubtitleLayout, sampledWaveDy, wrapForBox, type SubtitleBox, type SubtitleFace, type SubtitleRow, type SubtitleSource } from '../native/js/subtitleLayout.js';
import { VECTOR_GEOM, bevelBottomRgb, bevelSpan, strokeWidth, textBudget, tierTextScale, waveDy } from '../src/render/subtitleGeom.js';

/** Every character half an em wide; no line gap, so the bevel is `bevelSpan` exactly. */
const face: SubtitleFace = {
  advances: (chars, px) => chars.map(() => px / 2),
  metrics: (px) => [px * 0.8, px * 0.2, 0],
};

const box: SubtitleBox = { cssW: 960, cssH: 720, boxScale: 1.5, textScale: 1.2, tier: 0.75 };
const SCREEN_W = 640, SCREEN_H = 480;

let seq = 0;
const row = (obsah: string, o: Partial<SubtitleRow> = {}): SubtitleRow => ({
  obsah, barva: 'M', ys: -26, cilys: -26, startcount: 0, id: ++seq, block: seq, rgb: [200, 150, 60], ...o,
});
/** A subtitle system showing `rows`. */
const sys = (...rows: SubtitleRow[]): SubtitleSource => ({ debugLines: () => rows, vectorScreen: { w: SCREEN_W, h: SCREEN_H } });
const SCALE = tierTextScale(box.textScale, box.boxScale, box.tier);
const FULL = Number((VECTOR_GEOM.fontPx * SCALE).toFixed(2));

describe('native subtitle layout', () => {
  it('centres settled lines in the box, the lowest on its bottom border, in the speaker bevel', () => {
    const t = row('Ahoj', { cilys: -52 });
    const f = new SubtitleLayout(face).layout(sys(t, row('Ahoj')), 100, box);
    const px = FULL;
    const [line, lowest] = f.lines;
    expect(line!.fontPx).toBe(px);
    // The descent (whole pixels) and half the outline are below the baseline, nothing else is.
    const fs = VECTOR_GEOM.fontPx * SCALE;
    expect(lowest!.baseline + Math.round(px * 0.2) + strokeWidth(fs) / 2).toBeCloseTo(box.cssH, 9);
    expect(lowest!.baseline - line!.baseline).toBeCloseTo(VECTOR_GEOM.row * VECTOR_GEOM.scale * SCALE, 9);
    const w = Math.ceil((px / 2) * 64) / 64;
    expect(line!.glyphs.map((g) => g.x)).toEqual([0, 1, 2, 3].map((i) => Math.round(((box.cssW - 4 * w) / 2) * 64) / 64 + i * w));
    expect(line!.glyphs.every((g) => g.dy === 0)).toBe(true);
    expect(line!.top).toEqual([200, 150, 60]);
    expect(line!.bottom).toEqual(bevelBottomRgb(200, 150, 60));
    expect(line!.bevelTop).toBeCloseTo(bevelSpan(fs).top, 1);
    expect(line!.bevelBottom).toBeCloseTo(bevelSpan(fs).bottom, 1);
  });

  it('stands rows under the room where there is space, the rest whole on its wall', () => {
    const rows = [row('a', { cilys: -78 }), row('b', { cilys: -52 }), row('c')];
    const px = Math.round(FULL * 0.8), desc = Math.round(FULL * 0.2);
    const half = strokeWidth(VECTOR_GEOM.fontPx * SCALE) / 2;
    const pitch = VECTOR_GEOM.row * VECTOR_GEOM.scale * SCALE;
    const f = new SubtitleLayout(face).layout(sys(...rows), 100, { ...box, space: 2.5 * pitch });
    const [a, b, c] = f.lines.map((l) => ({ top: l.baseline - px - half, bottom: l.baseline + desc + half }));
    expect(a!.bottom).toBeCloseTo(box.cssH, 9);
    expect(b!.top).toBeGreaterThanOrEqual(box.cssH - 1e-6);
    expect(c!.bottom).toBeLessThanOrEqual(box.cssH + 2.5 * pitch);
  });

  it('breaks a message for the box: the tier shrinks the text, not the width it may fill', () => {
    const text = Array.from({ length: 28 }, () => 'xxxx').join(' ');
    const rows = wrapForBox(face, text, box);
    const budget = textBudget(box.cssW, SCALE);
    const width = (s: string): number => (s.length * FULL) / 2;
    expect(rows.join(' ')).toBe(text);
    expect(Math.max(...rows.map(width))).toBeLessThanOrEqual(budget);
    expect(rows).toHaveLength(Math.ceil(width(text) / budget));
    // Broken to fit, so the fit has nothing left to shrink.
    const f = new SubtitleLayout(face).layout(sys(...rows.map((r) => row(r, { block: 700 }))), 100, box);
    expect(f.lines.every((l) => l.fontPx === FULL)).toBe(true);
  });

  it('draws the FFT quote bytes as an ellipsis and a closing quote, and inks no spaces', () => {
    const f = new SubtitleLayout(face).layout(sys(row('a "b`')), 100, box);
    expect(f.lines[0]!.glyphs.map((g) => g.ch).join('')).toBe('a\u2026b\u2019');
  });

  it('shows glyph i once the wave reaches it, riding the keyframed curve until it settles', () => {
    const t = row('abcdef', { startcount: 10 });
    const L = new SubtitleLayout(face);
    expect(L.layout(sys(t), 10, box).lines[0]!.glyphs).toEqual([]);
    // Half a tick in: p = 2.5 - (i + 1), so glyphs 0 and 1 have started.
    const mid = L.layout(sys(t), 10.5, box).lines[0]!.glyphs;
    expect(mid.map((g) => g.ch).join('')).toBe('ab');
    const amp = VECTOR_GEOM.under * VECTOR_GEOM.scale * SCALE;
    // Three ticks in: the first glyph is on its way up (p = 14).
    const up = L.layout(sys(t), 13, box).lines[0]!.glyphs;
    expect(up).toHaveLength(6);
    expect(up[0]!.dy).toBeCloseTo(sampledWaveDy(14, amp), 9);
    expect(up[0]!.dy).toBeLessThan(0);
    expect(L.layout(sys(t), 30, box).lines[0]!.glyphs.every((g) => g.dy === 0)).toBe(true);
  });

  it('puts a new row where it will rest, and slides it up for a newer one', () => {
    // Still a row under the border as far as the engine's scroll goes.
    const rows = [row('Ahoj', { ys: 0 })];
    const said: SubtitleSource = { debugLines: () => rows, vectorScreen: { w: SCREEN_W, h: SCREEN_H } };
    const L = new SubtitleLayout(face);
    const rest = L.layout(said, 0, box).lines[0]!.baseline;
    expect(rest).toBeLessThan(box.cssH);
    rows[0] = { ...rows[0]!, cilys: -52 };
    rows.push(row('Hej', { ys: 26 }));
    const pitch = VECTOR_GEOM.row * VECTOR_GEOM.scale * SCALE;
    const older = (now: number): number => rest - L.layout(said, now, box).lines[0]!.baseline;
    expect(older(5)).toBeCloseTo(0, 9);
    expect(L.layout(said, 5, box).lines[1]!.baseline).toBeCloseTo(rest, 9);
    expect(older(6)).toBeCloseTo(pitch / 2, 9);
    expect(older(7)).toBeCloseTo(pitch, 9);
    expect(older(20)).toBeCloseTo(pitch, 9);
  });

  it('has a long row said within 0.8 s, and leaves a short one its letter by letter pace', () => {
    const shown = (text: string, now: number): number =>
      new SubtitleLayout(face).layout(sys(row(text)), now, box).lines[0]!.glyphs.length;
    expect(shown('x'.repeat(90), 10.4)).toBe(90);
    expect(shown('x'.repeat(20), 2)).toBe(10);
  });

  it('samples the wave as the compositor runs it: at each keyframe, straight between, never below the line', () => {
    const step = VECTOR_GEOM.waveLen / 24;
    for (const k of [0, 5, 23]) expect(sampledWaveDy(k * step, 30)).toBeCloseTo(Number(Math.min(0, waveDy(k * step, 30)).toFixed(2)), 9);
    const half = sampledWaveDy(5.5 * step, 30);
    expect(half).toBeCloseTo((sampledWaveDy(5 * step, 30) + sampledWaveDy(6 * step, 30)) / 2, 9);
    expect(sampledWaveDy(VECTOR_GEOM.waveLen + 7, 30)).toBe(0);
  });

  it('fits a message to the room as one size, and keeps a built row at the fit it was built with', () => {
    // Too wide at full size: 120 glyphs of half an em in a 640-px room.
    const wide = row('x'.repeat(120), { block: 900 });
    const short = row('xx', { block: 900, ys: 0 });
    const L = new SubtitleLayout(face);
    const rows = [wide, short];
    const one: SubtitleSource = { debugLines: () => rows, vectorScreen: { w: SCREEN_W, h: SCREEN_H } };
    const [a, b] = L.layout(one, 100, box).lines;
    expect(a!.fontPx).toBeLessThan(FULL);
    expect(b!.fontPx).toBe(a!.fontPx);
    // A later, short message in its own block is full size; the built ones do not change.
    const next = row('yy', { ys: 26 });
    rows.push(next);
    const again = L.layout(one, 101, box).lines;
    expect(again.map((l) => l.fontPx)).toEqual([a!.fontPx, a!.fontPx, FULL]);
  });

  it('forgets the fits when the subtitle system changes or is torn down: row ids start again at 1', () => {
    const L = new SubtitleLayout(face);
    const wide = row('x'.repeat(120), { id: 1, block: 1 });
    expect(L.layout(sys(wide), 100, box).lines[0]!.fontPx).toBeLessThan(FULL);
    // A restart or a room entry: a new system, whose first row is id 1 again.
    expect(L.layout(sys(row('Ahoj', { id: 1, block: 1 })), 100, box).lines[0]!.fontPx).toBe(FULL);
    // Torn down while nothing is shown (`reset`, the browser's clearDomSubtitles): even the
    // same source no longer remembers the fit row 1 was built with.
    const rows = [wide];
    const same: SubtitleSource = { debugLines: () => rows, vectorScreen: { w: SCREEN_W, h: SCREEN_H } };
    expect(L.layout(same, 100, box).lines[0]!.fontPx).toBeLessThan(FULL);
    L.reset();
    rows[0] = row('Ahoj', { id: 1, block: 1 });
    expect(L.layout(same, 100, box).lines[0]!.fontPx).toBe(FULL);
  });
});
