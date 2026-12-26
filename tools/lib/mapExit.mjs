/**
 * The AI world map without its EXIT label, and the label as a separate patch.
 *
 * The original paints EXIT into both map layers (mapa-0 dark, mapa-1 lit). Only the desktop
 * app can quit, so everywhere else the label was a button that did nothing. The two shipped
 * layers therefore have it painted out, and what it looked like is cut into a small
 * `mapa-N-exit_ai.webp` which the desktop app lays back over them
 * (src/render/worldMapAi.ts). The original BMPs, and the tiers drawn from them, keep it.
 *
 * `tools/map-exit/retouch.webp` is the paint: the wall, the root and the tips of the skull's
 * teeth, RGBA at ×4, with a feathered alpha that covers only the letters, their halo and
 * their shadow. It was made with an image model from the shipped layer and colour-matched to
 * it, so changing the map's upscaling model may call for a new one.
 *
 * Both map builders (tools/build-map-ai.mjs, tools/studio/build-ai.mjs) pass a FRESH upscale
 * through here. Never pass a shipped layer: its label is already gone, and the patch cut
 * from it would be the retouch.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RETOUCH = join(dirname(fileURLToPath(import.meta.url)), '..', 'map-exit', 'retouch.webp');
const MAP = { w: 2560, h: 1920 };
/** The patch on the ×4 map. Must match EXIT_PATCH in src/render/worldMapAi.ts. */
const PATCH = { x: 2064, y: 256, w: 416, h: 288 };

/** The label patch that goes with a map layer, or null for any other menu picture. */
export const exitPatchName = (name) => (name === 'mapa-0' || name === 'mapa-1' ? `${name}-exit_ai.webp` : null);

/** What the retouch adds to a map layer's build stamp, so repainting it rebuilds the layer. */
export const exitStamp = (name) =>
  exitPatchName(name) ? `:exit${createHash('md5').update(readFileSync(RETOUCH)).digest('hex').slice(0, 8)}` : '';

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr?.toString().slice(0, 200)}`);
}

function decode(file, fmt, bytes, { w, h }, work) {
  const raw = join(work, `exit.${fmt}`);
  ffmpeg(['-i', file, '-f', 'rawvideo', '-pix_fmt', fmt, raw]);
  const buf = readFileSync(raw);
  if (buf.length !== w * h * bytes) throw new Error(`${file}: expected ${w}x${h} (the retouch is painted at x4)`);
  return buf;
}

function encodePng(rgb, { w, h }, out, work) {
  const raw = join(work, 'exit-out.rgb');
  writeFileSync(raw, rgb);
  ffmpeg(['-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', `${w}x${h}`, '-i', raw, out]);
}

/** Split a freshly upscaled ×4 layer into two PNGs in `work`: the map without the label, and the label. */
export function splitExitLabel(layerPng, work) {
  const map = decode(layerPng, 'rgb24', 3, MAP, work);
  const paint = decode(RETOUCH, 'rgba', 4, PATCH, work);
  const label = Buffer.alloc(PATCH.w * PATCH.h * 3);
  for (let y = 0; y < PATCH.h; y++) {
    for (let x = 0; x < PATCH.w; x++) {
      const m = ((PATCH.y + y) * MAP.w + PATCH.x + x) * 3;
      const p = y * PATCH.w + x;
      const a = paint[p * 4 + 3] / 255;
      for (let c = 0; c < 3; c++) {
        label[p * 3 + c] = map[m + c];
        map[m + c] = Math.round(map[m + c] * (1 - a) + paint[p * 4 + c] * a);
      }
    }
  }
  const out = { clean: join(work, 'clean.png'), label: join(work, 'label.png') };
  encodePng(map, MAP, out.clean, work);
  encodePng(label, PATCH, out.label, work);
  return out;
}
