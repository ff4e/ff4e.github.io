/**
 * Whole-fish sprites for the shipped `ai` tier.
 *
 * FFNG stages each fish as a body plus a full-frame head overlay, and the game stacks
 * them (enhancedArtSource.drawFish). That is seamless at 1×, but upscaling the two
 * layers SEPARATELY gives each its own outline and shading, so the head layer's box
 * shows as a seam. The `ai` tier instead composes every body+head combination the game
 * can show at 1×, upscales it as ONE picture, and draws it as one sprite
 * (src/render/roomAi.ts drawFish, aiWholeFishKey).
 *
 * Which combinations (src/app/fishFrame.ts): a resting body (tl_zaklad) or a moving
 * swim/vertical body (tl_plav, tl_nahoru/dolu) wears whichever head headFor picks —
 * talking, pushing, a room-set face (xicht) or the blink. The turn (tl_otocka) and
 * turned-to-partner (tl_mluvi_na) bodies never take an overlay: their face is drawn in.
 * The set is the full product of those bodies with every head src/render/
 * enhancedArtSource.ts FISH_HEAD_FILE maps, not just the pairs a room asks for today,
 * so a room script setting another face still finds art. test/aiFish.test.ts holds the
 * set against FISH_BODY_FILE × FISH_HEAD_FILE.
 *
 * Only the RIGHT-facing set is upscaled and shipped: the FFNG left frames are exact
 * mirrors of the right ones (all 66, both sizes), and the runtime mirrors on draw. The
 * skeleton is the exception — the death dissolve (AiTarget.disintegrate) cannot mirror,
 * so it ships both facings, the left one being the mirrored right upscale.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { decodePngRgba, encodePngRgba } from './upscale.mjs';

const seq = (stem, n) => Array.from({ length: n }, (_, i) => `${stem}_${String(i).padStart(2, '0')}`);

/** Bodies that wear a head overlay (resting, swimming, vertical). */
export const HEADED_BODIES = [...seq('body_rest', 3), ...seq('body_swam', 6), ...seq('body_vertical', 6)];
/** Bodies drawn with no overlay: the turn, the turned-to-partner pose, the skeleton. */
export const BARE_BODIES = [...seq('body_turn', 3), ...seq('body_talk', 3), 'body_skeleton_00'];
/** Every head FISH_HEAD_FILE maps (src/render/enhancedArtSource.ts). */
export const HEADS = [
  'head_pushing', 'head_blink', 'head_shock', 'head_smile',
  'head_talking_01', 'head_talking_02', 'head_scowl_00', 'head_scowl_01',
];
export const SKELETON = 'body_skeleton_00';

/** Shipped stem of a whole-fish frame; a bare body keeps its own name. Mirrors aiWholeFishKey. */
export const wholeFishName = (body, head) => (head ? `${body}__${head}` : body);

/** Every frame of the set: { body, head|null, name }. */
export function wholeFishFrames() {
  const out = [];
  for (const body of HEADED_BODIES) {
    out.push({ body, head: null, name: wholeFishName(body, null) });
    for (const head of HEADS) out.push({ body, head, name: wholeFishName(body, head) });
  }
  for (const body of BARE_BODIES) out.push({ body, head: null, name: body });
  return out;
}

/** Straight-alpha source-over, in place on `dst` — the stacking the game does at 1×. */
export function over(dst, src) {
  for (let i = 0; i < dst.length; i += 4) {
    const a = src[i + 3] / 255;
    if (!a) continue;
    const da = dst[i + 3] / 255, oa = a + da * (1 - a);
    for (let c = 0; c < 3; c++) dst[i + c] = Math.round((src[i + c] * a + dst[i + c] * da * (1 - a)) / oa);
    dst[i + 3] = Math.round(oa * 255);
  }
  return dst;
}

/**
 * Compose `body` (+ `head`) from `<dir>/<size>/<facing>/<name>.<ext>` → PNG at `dst`.
 * Returns a hash of the composed pixels, so a cache keys on what was actually upscaled.
 */
export function composeFrame(dir, size, facing, body, head, ext, dst) {
  const b = decodePngRgba(join(dir, size, facing, `${body}.${ext}`));
  if (head) over(b.rgba, decodePngRgba(join(dir, size, facing, `${head}.${ext}`)).rgba);
  if (dst) encodePngRgba(b.rgba, b.w, b.h, dst);
  return createHash('md5').update(`${b.w}x${b.h}:`).update(b.rgba).digest('hex');
}

/** Mirror a PNG horizontally (the left-facing skeleton from the right one). */
export function mirrorPng(src, dst) {
  const { rgba, w, h } = decodePngRgba(src);
  const out = new Uint8Array(rgba.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, d = (y * w + (w - 1 - x)) * 4;
    for (let c = 0; c < 4; c++) out[d + c] = rgba[s + c];
  }
  encodePngRgba(out, w, h, dst);
}
