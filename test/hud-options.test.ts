import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFfp } from '../src/data/ffp.js';
import { composeOptions, hitTest, sliderIndex, sliderX, OBLMYSI, OBLROH, NOBLMYSI, PANEL_W, type OptionsState } from '../src/render/hud.js';
import { undoInk } from '../src/render/panelUndo.js';

describe('control-panel hit-testing (oblmysi, Uovl.pas)', () => {
  it('resolves the normal-panel regions 1..16', () => {
    // Centres of a few known regions (from OBLMYSI geometry).
    expect(hitTest(75, 197)).toBe(1); // little up (circle)
    expect(hitTest(75, 25)).toBe(6); // big up
    expect(hitTest(76, 158)).toBe(11); // swap (rect)
    expect(hitTest(30, 326)).toBe(12); // save
    expect(hitTest(30, 382)).toBe(15); // restart
    expect(hitTest(130, 360)).toBe(16); // options corner (roh)
  });

  it('does not expose options regions on the normal panel', () => {
    // A point inside the sound-slider rect is region 17 only in the options state
    // (on the normal panel this spot maps to nothing).
    expect(hitTest(140, 90)).toBe(0);
    expect(hitTest(140, 90, false)).toBe(0);
    expect(hitTest(140, 90, true)).toBe(17);
  });

  it('resolves the options regions 16..26 in the options state', () => {
    expect(hitTest(76, 85, true)).toBe(17); // sound slider
    expect(hitTest(76, 134, true)).toBe(18); // voices slider
    expect(hitTest(76, 183, true)).toBe(19); // music slider
    expect(hitTest(28, 246, true)).toBe(20); // subtitles czech
    expect(hitTest(75, 246, true)).toBe(21); // subtitles english
    expect(hitTest(124, 246, true)).toBe(22); // subtitles off
    expect(hitTest(28, 321, true)).toBe(25); // voices czech
    expect(hitTest(75, 321, true)).toBe(26); // voices english
    expect(hitTest(124, 321, true)).toBe(0); // the voices row has no "off"
    expect(hitTest(56, 359, true)).toBe(23); // help
    expect(hitTest(130, 360, true)).toBe(16); // corner still works in options
  });

  it('exposes the corner as the shared boundary of both ranges', () => {
    expect(OBLROH).toBe(16);
    expect(NOBLMYSI).toBe(26);
    expect(OBLMYSI.length).toBe(27); // 0 (unused) + 1..26
  });

  it('hits the UNDO button above SAVE on the normal panel only', () => {
    expect(hitTest(25, 308)).toBe(24); // undo (panelUndo.ts)
    expect(hitTest(25, 326)).toBe(12); // save, just below it
    expect(hitTest(76, 300)).toBe(2); // the K arrow beside it
    expect(hitTest(25, 308, true)).toBe(25); // under it on the options face: voices, Czech
  });

  it('takes only UNDO’s N from the stone corner and stands it on D’s baseline, a row taller', () => {
    const { images, palette } = parseFfp(new Uint8Array(readFileSync(join(__dirname, '..', 'public', 'data', 'Menu', 'panel.ffp'))));
    const normal = images[1]!.slice();
    const plain = normal.slice();
    undoInk(normal, images, palette);
    // Substitute plain stone for the OPTIONS inscription without changing MUSIC.
    const blank = images.map(img => img.slice());
    for (let y = 334; y <= 356; y++) blank[1]!.fill(images[1]![351 * PANEL_W + 146]!, y * PANEL_W + 133, (y + 1) * PANEL_W);
    undoInk(plain, blank, palette);
    const rows = new Set<number>();
    normal.forEach((px, i) => {
      if (px === plain[i]) return;
      expect(i % PANEL_W).toBeGreaterThanOrEqual(13);
      expect(i % PANEL_W).toBeLessThan(26);
      rows.add(Math.floor(i / PANEL_W));
    });
    expect([...rows]).toEqual([304, 305, 306, 307, 308, 309, 310, 311, 312, 313]);
  });

  it('lights each language and Help button over its own hit region', () => {
    const ffp = parseFfp(new Uint8Array(readFileSync(join(__dirname, '..', 'public', 'data', 'Menu', 'panel.ffp'))));
    const base: OptionsState = { volume: { effect: 0, voice: 0, music: 0 }, subtitles: 'cz', voices: 'cz', helpActive: false, scrollFrame: -1 };
    /** The pixels inside a region's hit rectangle. */
    const pixels = (st: OptionsState, region: number): number[] => {
      const [, x1, y1, x2, y2] = OBLMYSI[region]!;
      const face = composeOptions(ffp.images, ffp.cudl, st);
      const out: number[] = [];
      for (let y = y1!; y <= y2!; y++) for (let x = x1!; x <= x2!; x++) out.push(face[y * PANEL_W + x]!);
      return out;
    };
    const lit: [number, OptionsState, OptionsState][] = [
      [20, { ...base, subtitles: 'en' }, base],
      [21, base, { ...base, subtitles: 'en' }],
      [22, base, { ...base, subtitles: 'off' }],
      [25, { ...base, voices: 'en' }, base],
      [26, base, { ...base, voices: 'en' }],
      [23, base, { ...base, helpActive: true }],
    ];
    for (const [region, off, on] of lit) {
      const a = pixels(off, region), b = pixels(on, region);
      // Most of the button changes: the lit picture is drawn over the whole of it, not beside it.
      expect(a.filter((px, i) => px !== b[i]).length / a.length, `region ${region}`).toBeGreaterThan(0.3);
    }
  });

  it('maps a slider click x to the 0..12 index (PomObl = (x-12) div 10)', () => {
    expect(sliderIndex(12)).toBe(0);
    expect(sliderIndex(11)).toBe(0); // clamps below the track
    expect(sliderIndex(22)).toBe(1);
    expect(sliderIndex(141)).toBe(12);
    expect(sliderIndex(999)).toBe(12); // clamps above
  });

  it('sliderX is the exact inverse of sliderIndex over the whole track', () => {
    // The touch Options has an index and needs a panel x to dispatch through
    // panelAction (src/app/touchOptions.ts). If this round trip ever slipped, a slider
    // there would set a neighbouring volume and nothing would say so.
    for (let i = 0; i <= 12; i++) expect(sliderIndex(sliderX(i))).toBe(i);
    expect(sliderX(0)).toBe(12); // the left end of the track
    expect(sliderX(12)).toBe(132); // inside it: the track runs to 141
    expect(sliderX(-3)).toBe(12); // clamps, like sliderIndex
    expect(sliderX(99)).toBe(132);
  });
});
