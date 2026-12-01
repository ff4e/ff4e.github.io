/**
 * The "AnimeSharp inside Real-CUGAN outline" recipe, picked in the fish comparison
 * (tools/build-fish-gallery.mjs): 4x-AnimeSharp draws the fill and inner lines, Real-CUGAN
 * (cugan_c, the Studio default) the outer outline and the silhouette. Both inputs are
 * full ×SCALE upscales of the SAME source frame; transplantOutline() merges them, and
 * recipeUpscale() runs the whole thing at any scale. It ships as the `ai` tier's
 * whole-fish sprites (tools/studio/build-ai.mjs buildFish).
 *
 * AnimeSharp runs through spandrel + torch, so it needs (missing → animeSharpRaw throws):
 *   ANIMESHARP_PTH    4x-AnimeSharp.pth
 *   TORCH_PY          a python with torch, numpy, Pillow, spandrel
 *   TORCH_PYTHONPATH  optional extra PYTHONPATH (e.g. a --target dir holding spandrel)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODEL_BY_ID, decodePngRgba, encodePngRgba, generateVariantAt } from './upscale.mjs';

const RUNNER = `
import sys, numpy as np, torch, spandrel
from PIL import Image
m = spandrel.ModelLoader().load_from_file(sys.argv[1]).eval()
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
m = m.to(dev)
x = np.asarray(Image.open(sys.argv[2]).convert('RGB'), dtype=np.float32) / 255
t = torch.from_numpy(x).permute(2, 0, 1)[None].to(dev)
with torch.no_grad(): y = m(t)[0].clamp(0, 1).permute(1, 2, 0).cpu().numpy()
Image.fromarray((y * 255 + 0.5).astype(np.uint8)).save(sys.argv[3])
`;
let runnerPath = null;

export const animeSharpAvailable = () =>
  !!process.env.ANIMESHARP_PTH && existsSync(process.env.ANIMESHARP_PTH)
  && !!process.env.TORCH_PY && existsSync(process.env.TORCH_PY);

/**
 * Raw ×4 AnimeSharp of an OPAQUE RGB png (alpha ignored). For sprites, pass it as the
 * `run` of a Studio spec so buildSprite's matte pipeline handles transparency:
 *   buildSprite(src, dst, { id: 'animesharp', run: animeSharpRaw }, bins, 4)
 */
export function animeSharpRaw(inPng, outPng, scale = 4) {
  if (scale !== 4) throw new Error(`AnimeSharp is ×4 only (asked ${scale})`);
  if (!animeSharpAvailable()) throw new Error('AnimeSharp not available — set ANIMESHARP_PTH and TORCH_PY');
  if (!runnerPath) {
    runnerPath = join(mkdtempSync(join(tmpdir(), 'animesharp-')), 'run.py');
    writeFileSync(runnerPath, RUNNER);
  }
  const r = spawnSync(process.env.TORCH_PY, [runnerPath, process.env.ANIMESHARP_PTH, inPng, outPng], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, PYTHONPATH: process.env.TORCH_PYTHONPATH || '' },
  });
  if (r.status !== 0) throw new Error(`animesharp: exit ${r.status} ${String(r.stderr || '').slice(-300)}`);
}

/** Chamfer distance (≈ Euclidean, upscaled px) from every pixel to the nearest seed. */
function chamfer(seed, w, h) {
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = seed[i] ? 0 : 1e9;
  const D = Math.SQRT2;
  const relax = (i, j, c) => { if (d[j] + c < d[i]) d[i] = d[j] + c; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x > 0) relax(i, i - 1, 1);
    if (y > 0) { relax(i, i - w, 1); if (x > 0) relax(i, i - w - 1, D); if (x < w - 1) relax(i, i - w + 1, D); }
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (x < w - 1) relax(i, i + 1, 1);
    if (y < h - 1) { relax(i, i + w, 1); if (x < w - 1) relax(i, i + w + 1, D); if (x > 0) relax(i, i + w - 1, D); }
  }
  return d;
}
/**
 * The OUTER outline of a rendered fish: near-black pixels reachable from the outside
 * (transparency, or the frame border — the fish touches its frame where it pushes and
 * holds things) through other near-black pixels, restricted to pixels whose `limit` is
 * ≤ `depth`.
 */
function outerBand(rgba, opaque, limit, w, h, depth) {
  const N = w * h, band = new Uint8Array(N), stack = [];
  const dark = (i) => Math.max(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) < 45;
  const ok = (i) => opaque[i] && !band[i] && dark(i) && limit[i] <= depth;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!opaque[i]) continue;
    const onEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1
      || !opaque[i - 1] || !opaque[i + 1] || !opaque[i - w] || !opaque[i + w];
    if (onEdge && ok(i)) { band[i] = 1; stack.push(i); }
  }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j >= 0 && j < N && ok(j)) { band[j] = 1; stack.push(j); }
    }
  }
  return band;
}
/**
 * Where the ORIGINAL art has its outer outline, at 1×: near-black pixels 8-adjacent to the
 * outside (transparency or the frame edge), plus the inner layer of a 2-px outline (a
 * dark pixel touching both that ring and the fill). Inner lines that meet the outline
 * contribute at most that one pixel.
 */
export function sourceOutline(src) {
  const { rgba, w, h } = src, N = w * h;
  const op = (x, y) => x >= 0 && y >= 0 && x < w && y < h && rgba[(y * w + x) * 4 + 3] >= 128;
  // The original outline is near-black in both fish; dark reds (the small fish's lips,
  // which touch the frame edge) and dark blues are shading, not outline.
  const dark = (i) => Math.max(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) < 40;
  const n8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  const ring = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (op(x, y) && dark(i) && n8.some(([dx, dy]) => !op(x + dx, y + dy))) ring[i] = 1;
  }
  const out = ring.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (ring[i] || !op(x, y) || !dark(i)) continue;
    const byRing = n8.some(([dx, dy]) => op(x + dx, y + dy) && ring[(y + dy) * w + x + dx]);
    const byFill = n8.some(([dx, dy]) => op(x + dx, y + dy) && !dark((y + dy) * w + x + dx));
    if (byRing && byFill) out[i] = 2;
  }
  return out;
}
/**
 * AnimeSharp's fill and inner lines inside Real-CUGAN's outline and silhouette.
 * Replaced = the outer dark band of EITHER model (so neither keeps a thicker band
 * inside the other's), but only within the original art's own outline footprint
 * (sourceOutline, ×scale, grown by `margin` px) — so dark inner lines and shading that
 * touch the outline stay AnimeSharp's. Feathered by `feather` px; alpha is Real-CUGAN's.
 */
export function transplantOutline(fillPng, linePng, srcPng, outPng, { margin = 1, feather = 1 } = {}) {
  const A = decodePngRgba(fillPng), C = decodePngRgba(linePng), { w, h } = C, N = w * h;
  const src = decodePngRgba(srcPng), k = w / src.w, so = sourceOutline(src);
  const opaque = new Uint8Array(N), foot = new Uint8Array(N);
  for (let i = 0; i < N; i++) opaque[i] = C.rgba[i * 4 + 3] >= 128 ? 1 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    foot[y * w + x] = so[Math.floor(y / k) * src.w + Math.floor(x / k)] ? 1 : 0;
  }
  const dFoot = chamfer(foot, w, h);
  const allowed = new Float32Array(N);
  for (let i = 0; i < N; i++) allowed[i] = dFoot[i] <= margin ? 0 : 1;
  const bandC = outerBand(C.rgba, opaque, allowed, w, h, 0);
  const bandA = outerBand(A.rgba, opaque, allowed, w, h, 0);
  const replace = new Uint8Array(N);
  for (let i = 0; i < N; i++) replace[i] = !opaque[i] || bandC[i] || bandA[i] ? 1 : 0;
  const dR = chamfer(replace, w, h);
  const out = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const t = Math.max(0, Math.min(1, 1 - dR[i] / (feather + 1)));
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(C.rgba[i * 4 + c] * t + A.rgba[i * 4 + c] * (1 - t));
    out[i * 4 + 3] = C.rgba[i * 4 + 3];
  }
  encodePngRgba(out, w, h, outPng);
}

/** AnimeSharp as a Studio model spec: a ×4-only network, run through the matte pipeline. */
export const ANIMESHARP_SPEC = { id: 'animesharp', label: '4x-AnimeSharp', run: animeSharpRaw };
/** Bump when the recipe's output changes, so build stamps and caches keyed on it miss. */
export const RECIPE_ID = 'as-in-cugan-v1';

/**
 * The whole recipe for one sprite with alpha: Real-CUGAN conservative and AnimeSharp
 * each upscale the SAME `srcPng` to exactly `scale`× through the Studio's own sprite
 * pipeline (generateVariantAt: colour and matte separately), then transplantOutline
 * merges them. At ×4 this is byte-for-byte the pipeline the fish gallery compared. Any
 * other scale takes the Studio's rule for a model that cannot reach it natively: chain
 * its own passes past the target (AnimeSharp ×4·×4, Real-CUGAN its 2/3/4 steps) and
 * area-resample down — so both inputs land on the same grid before the merge, which is
 * scale-generic (it reads the ratio off the source).
 */
export function recipeUpscale(srcPng, dstPng, scale, bins) {
  const work = mkdtempSync(join(tmpdir(), 'recipe-'));
  try {
    const line = join(work, 'line.png'), fill = join(work, 'fill.png');
    generateVariantAt(srcPng, line, MODEL_BY_ID.cugan_c, true, bins, scale);
    generateVariantAt(srcPng, fill, ANIMESHARP_SPEC, true, bins, scale);
    transplantOutline(fill, line, srcPng, dstPng);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
