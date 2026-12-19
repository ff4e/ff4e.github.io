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

/**
 * Pixels retouched in the 1× picture the UPSCALER sees, never in the staged art the
 * enhanced tier draws. Keyed `<size>/<frame name>` (right-facing), each entry
 * `[x, y, grey]`. Keep this to cases where the model visibly invents detail.
 *
 * small/body_turn_01, the fish facing the player: the right eye's pupil is drawn dark
 * grey (0x39/0x21/0x32) where the left eye's is black, and AnimeSharp breaks that grey
 * into stray strokes across the eye. Darkening it to the left pupil's black gives a
 * clean pupil between the two whites, like the left eye.
 *
 * small/body_talk_00..02, turned to its partner (identical eyes in all three): the pupil
 * and the white below it carry mid-grey dither (0x34/0x47/0x66), which AnimeSharp draws
 * as a grey streak through the pupil and a dark line across the white. The pupil is set
 * to its own darkest grey and the white to one light grey.
 */
const TALK_EYE = [[31, 5, 0x1f], [31, 6, 0x1f], [32, 6, 0x1f],
  [33, 5, 0xd8], [34, 5, 0xd8], [35, 5, 0xd8], [33, 6, 0xd8], [34, 6, 0xd8], [35, 4, 0xe0]];
export const SOURCE_TOUCHUPS = {
  'small/body_turn_01': [[18, 4, 0], [18, 5, 0], [19, 5, 0], [18, 6, 0x10]],
  'small/body_talk_00': TALK_EYE,
  'small/body_talk_01': TALK_EYE,
  'small/body_talk_02': TALK_EYE,
};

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
 * `touchups` (SOURCE_TOUCHUPS) applies to right-facing frames only.
 */
export function composeFrame(dir, size, facing, body, head, ext, dst, touchups = null) {
  const b = decodePngRgba(join(dir, size, facing, `${body}.${ext}`));
  if (head) over(b.rgba, decodePngRgba(join(dir, size, facing, `${head}.${ext}`)).rgba);
  const fix = facing === 'right' ? touchups?.[`${size}/${wholeFishName(body, head)}`] : null;
  for (const [x, y, v] of fix ?? []) {
    const i = (y * b.w + x) * 4;
    b.rgba[i] = b.rgba[i + 1] = b.rgba[i + 2] = v;
  }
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
