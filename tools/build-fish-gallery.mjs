// Fish upscale comparison gallery.
//
// The shipped AI fish (public/enhanced-ai/_fish/x4) upscale every BODY and every HEAD
// overlay separately, then the runtime stacks them — so a talking/blinking fish shows a
// seam where the head layer's box ends. Every candidate here upscales the COMPOSED frame
// (body + head) instead, then compares scalers on it:
//
//   reference  NN ×4, and today's shipped per-layer art stacked the way the game stacks it
//   neural     Real-CUGAN (today's model), APISR, Real-ESRGAN anime models, waifu2x, AnimeSharp
//   pixel-art  ffmpeg xBR / hqx
//   vector     vtracer over the xBR result, rendered with resvg
//   outline    a candidate with its outline normalised to one width, in the source's colour
//   redraw     generative redraws dropped in tools/fish-gallery/redraw/<frame>.png
//
// Every raster candidate goes through the Studio's own matte pipeline (buildSprite: colour
// and alpha upscaled separately), so the comparison is like-for-like with what ships.
//
// Env (a candidate whose backend is missing is skipped, not fatal):
//   REALESRGAN_NCNN, REALCUGAN_NCNN, APISR_CLI   as for tools/studio
//   WAIFU2X_NCNN                                waifu2x-ncnn-vulkan binary (models-cunet beside it)
//   ANIMESHARP_PTH, TORCH_PY [, TORCH_PYTHONPATH]  4x-AnimeSharp weights + a python with torch+spandrel
//   VTRACER_PY                                  a python with vtracer + resvg_py
//
//   node tools/build-fish-gallery.mjs [--force] [--only=id,id]
//   python3 -m http.server -d tools/fish-gallery <port>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MODEL_BY_ID, requireBins, generateVariant, buildSprite, decodePngRgba, encodePngRgba, SCALE,
} from './studio/lib/upscale.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(root, 'tools', 'fish-gallery');
const SRC = join(root, 'public', 'enhanced', '_fish');
const SHIPPED = join(root, 'public', 'enhanced-ai', '_fish', `x${SCALE}`);
const argv = process.argv.slice(2);
const FORCE = argv.includes('--force');
const ONLY = (argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);

// Body + head pairs as the runtime draws them (src/app/fishFrame.ts: a resting fish is
// an idle body + talking/blink head; a moving one may wear the pushing head; the
// turned-to-partner `body_talk_*` frames have the head baked in and take no overlay).
// `seq` groups frames that play one after another.
const POSES = [
  ['rest', 'body_rest_00', null, 'talk'],
  ['talkA', 'body_rest_00', 'head_talking_01', 'talk'],
  ['talkB', 'body_rest_01', 'head_talking_02', 'talk'],
  ['blink', 'body_rest_02', 'head_blink', 'blink'],
  ['rest2', 'body_rest_02', null, 'blink'],
  ['push0', 'body_swam_00', 'head_pushing', 'push'],
  ['push3', 'body_swam_03', 'head_pushing', 'push'],
  ['partner0', 'body_talk_00', null, 'partner'],
  ['partner1', 'body_talk_01', null, 'partner'],
  ['partner2', 'body_talk_02', null, 'partner'],
  ['swim0', 'body_swam_00', null, 'swim'],
  ['swim2', 'body_swam_02', null, 'swim'],
  ['swim4', 'body_swam_04', null, 'swim'],
  ['turn1', 'body_turn_01', null, 'turn'],
  ['vert2', 'body_vertical_02', null, 'vert'],
];
const FRAMES = ['small', 'big'].flatMap((size) => POSES.map(([pose, body, head, seq]) => ({
  id: `${size}-${pose}`, size, body, head, seq: `${size}-${seq}`,
})));

const run = (label, cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], ...opts });
  if (r.status !== 0) throw new Error(`${label}: exit ${r.status} ${String(r.stderr || '').slice(-300)}`);
};

function over(dst, src) {
  for (let i = 0; i < dst.length; i += 4) {
    const a = src[i + 3] / 255;
    if (!a) continue;
    const da = dst[i + 3] / 255, oa = a + da * (1 - a);
    for (let c = 0; c < 3; c++) dst[i + c] = Math.round((src[i + c] * a + dst[i + c] * da * (1 - a)) / oa);
    dst[i + 3] = Math.round(oa * 255);
  }
  return dst;
}

/** Stack `head` over `body` (both in `dir`, ext `ext`) → PNG. */
function compose(dir, size, body, head, ext, dst) {
  const b = decodePngRgba(join(dir, size, 'right', `${body}.${ext}`));
  if (head) over(b.rgba, decodePngRgba(join(dir, size, 'right', `${head}.${ext}`)).rgba);
  encodePngRgba(b.rgba, b.w, b.h, dst);
}

// ---- uniform rim ------------------------------------------------------------
// Exact Euclidean distance transform (Felzenszwalb & Huttenlocher), 1-D pass.
function edt1d(f, n) {
  const d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    while ((s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])) <= z[k]) k--;
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  return d;
}
/** Distance from every pixel to the nearest pixel where `src` is truthy. */
function edt(src, w, h) {
  const INF = 1e20, g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = src[i] ? 0 : INF;
  const col = new Float64Array(h), row = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = g[y * w + x];
    const d = edt1d(col, h);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x] = g[y * w + x];
    const d = edt1d(row, w);
    for (let x = 0; x < w; x++) g[y * w + x] = Math.sqrt(d[x]);
  }
  return g;
}
/** The outline colour: mean of the darkest third of the source's edge pixels. */
function rimColour(src) {
  const { rgba, w, h } = src, edge = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (rgba[i * 4 + 3] < 128) continue;
    const out = (xx, yy) => xx < 0 || yy < 0 || xx >= w || yy >= h || rgba[(yy * w + xx) * 4 + 3] < 128;
    if (out(x - 1, y) || out(x + 1, y) || out(x, y - 1) || out(x, y + 1)) {
      edge.push([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
    }
  }
  edge.sort((a, b) => (a[0] * 3 + a[1] * 6 + a[2]) - (b[0] * 3 + b[1] * 6 + b[2]));
  const dark = edge.slice(0, Math.max(1, Math.round(edge.length / 3)));
  return [0, 1, 2].map((c) => Math.round(dark.reduce((s, p) => s + p[c], 0) / dark.length));
}
/** Gaussian blur of a float field, separable, edge-clamped. */
function blurField(f, w, h, sigma) {
  const r = Math.ceil(3 * sigma), k = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const t = new Float64Array(w * h), o = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += f[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r];
    t[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0;
    for (let i = -r; i <= r; i++) v += t[Math.min(h - 1, Math.max(0, y + i)) * w + x] * k[i + r];
    o[y * w + x] = v;
  }
  return o;
}
/**
 * The silhouette as a smooth signed distance (upscaled px, positive inside), built
 * from the SOURCE's own binary alpha rather than from any model's guess at it. xBR
 * redraws the pixel staircase as diagonals but, unlike a blur, keeps the one-pixel
 * gaps between fins open; a light blur of the resulting distance field then only
 * anti-aliases the edge.
 */
function smoothSilhouette(src, scale, sigma) {
  // Pad with transparency first: a fish touching its frame edge (the nose, the belly)
  // must get an outline there too, so outside the canvas counts as outside.
  const P = 2, pw = src.w + 2 * P, ph = src.h + 2 * P;
  const tmp = mkdtempSync(join(tmpdir(), 'fishsil-'));
  try {
    const m = new Uint8Array(pw * ph * 4);
    for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
      const sx = x - P, sy = y - P, o = (y * pw + x) * 4;
      const on = sx >= 0 && sy >= 0 && sx < src.w && sy < src.h && src.rgba[(sy * src.w + sx) * 4 + 3] >= 128;
      m[o] = m[o + 1] = m[o + 2] = on ? 255 : 0; m[o + 3] = 255;
    }
    const inP = join(tmp, 'm.png'), outP = join(tmp, 'mx.png');
    encodePngRgba(m, pw, ph, inP);
    ffScale(`xbr=${scale}`)(inP, outP);
    const big = decodePngRgba(outP), W = big.w, H = big.h, N = W * H;
    const inside = new Uint8Array(N), outside = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const on = big.rgba[i * 4] >= 128; inside[i] = on ? 1 : 0; outside[i] = on ? 0 : 1; }
    const dOut = edt(outside, W, H), dIn = edt(inside, W, H), sd = new Float64Array(N);
    for (let i = 0; i < N; i++) sd[i] = inside[i] ? dOut[i] - 0.5 : -(dIn[i] - 0.5);
    const b = blurField(sd, W, H, sigma);
    const w = src.w * scale, h = src.h * scale, o = new Float64Array(w * h), off = P * scale;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = b[(y + off) * W + x + off];
    return o;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
/**
 * Rebuild a candidate's OUTER outline: the silhouette comes from smoothSilhouette,
 * the model's own outer dark band is refilled with the neighbouring fill colour, and
 * a stroke of exactly `width` px is drawn along the new edge. Inner lines (fins, face)
 * are left as the model drew them. `ink` is 'model' (the model's own line colour, so
 * outer and inner lines match) or 'source' (the original art's olive outline).
 */
function restroke(inPng, srcPng, outPng, { width, ink = 'model', refill = true, sigma = 1.5 }) {
  const im = decodePngRgba(inPng), { w, h, rgba } = im;
  const src = decodePngRgba(srcPng);
  const sd = smoothSilhouette(src, w / src.w, sigma);
  const N = w * h, band = width + 2.5 * SCALE;
  const luma = (i) => 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  let colour;
  if (ink === 'source') colour = rimColour(src);
  else {
    const dark = [];
    for (let i = 0; i < N; i++) if (sd[i] > width && luma(i) < 45) dark.push(i);
    colour = dark.length
      ? [0, 1, 2].map((c) => Math.round(dark.reduce((s, i) => s + rgba[i * 4 + c], 0) / dark.length))
      : [16, 16, 16];
  }
  // Excess outer outline: dark, within the band, beyond the stroke. Refill it by
  // growing the neighbouring fill colours outwards from the interior, ring by ring.
  const known = new Uint8Array(N);
  let todo = [];
  for (let i = 0; i < N; i++) {
    if (sd[i] < width - 1 || (refill && sd[i] < band && luma(i) < 70)) todo.push(i); else known[i] = 1;
  }
  for (let pass = 0; pass < 4 * band && todo.length; pass++) {
    const next = [], snap = known.slice();
    for (const i of todo) {
      const x = i % w;
      let r = 0, g = 0, b = 0, n = 0;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= N || !snap[j]) continue;
        r += rgba[j * 4]; g += rgba[j * 4 + 1]; b += rgba[j * 4 + 2]; n++;
      }
      if (!n) { next.push(i); continue; }
      rgba[i * 4] = Math.round(r / n); rgba[i * 4 + 1] = Math.round(g / n); rgba[i * 4 + 2] = Math.round(b / n);
      known[i] = 1;
    }
    if (next.length === todo.length) break;
    todo = next;
  }
  for (let i = 0; i < N; i++) {
    const c = Math.min(1, Math.max(0, width + 0.5 - sd[i]));
    for (let k = 0; k < 3; k++) rgba[i * 4 + k] = Math.round(colour[k] * c + rgba[i * 4 + k] * (1 - c));
    rgba[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, sd[i] + 0.5)) * 255);
  }
  encodePngRgba(rgba, w, h, outPng);
}

/**
 * Remove the source's OUTER outline at 1×: dark pixels touching transparency (or the
 * frame edge), plus the inner layer of a 2-px outline, take the colour of the fill
 * they border. The model then paints fill right up to the silhouette and restroke()
 * draws the outline itself, at one width. Inner lines stay for the model to draw.
 */
function stripOutline(srcPng, dstPng) {
  const { rgba, w, h } = decodePngRgba(srcPng), N = w * h;
  const op = (x, y) => x >= 0 && y >= 0 && x < w && y < h && rgba[(y * w + x) * 4 + 3] >= 128;
  const dark = (i) => 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2] < 70;
  const strip = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!op(x, y) || !dark(i)) continue;
    for (let dy = -1; dy <= 1 && !strip[i]; dy++) for (let dx = -1; dx <= 1; dx++) if (!op(x + dx, y + dy)) { strip[i] = 1; break; }
  }
  const ring1 = strip.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (strip[i] || !op(x, y) || !dark(i)) continue;
    const n4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const byRing = n4.some(([dx, dy]) => op(x + dx, y + dy) && ring1[(y + dy) * w + x + dx]);
    const byFill = n4.some(([dx, dy]) => op(x + dx, y + dy) && !dark((y + dy) * w + x + dx));
    if (byRing && byFill) strip[i] = 2;
  }
  // Grow fill colours into the stripped pixels, ring by ring.
  let todo = [];
  const known = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (strip[i]) todo.push(i); else if (rgba[i * 4 + 3] >= 128) known[i] = 1;
  while (todo.length) {
    const next = [], snap = known.slice();
    for (const i of todo) {
      const x = i % w, y = (i - x) / w;
      let r = 0, g = 0, b = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const xx = x + dx, yy = y + dy, j = yy * w + xx;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || !snap[j]) continue;
        r += rgba[j * 4]; g += rgba[j * 4 + 1]; b += rgba[j * 4 + 2]; n++;
      }
      if (!n) { next.push(i); continue; }
      rgba[i * 4] = Math.round(r / n); rgba[i * 4 + 1] = Math.round(g / n); rgba[i * 4 + 2] = Math.round(b / n);
      known[i] = 1;
    }
    if (next.length === todo.length) break;   // an outline-only island: leave it dark
    todo = next;
  }
  encodePngRgba(rgba, w, h, dstPng);
}

// ---- backends ---------------------------------------------------------------
const env = process.env;
const bins = requireBins();
const has = (p) => !!p && existsSync(p);
const work = mkdtempSync(join(tmpdir(), 'fishgal-'));

const ANIMESHARP = join(work, 'animesharp.py');
writeFileSync(ANIMESHARP, `
import sys, numpy as np, torch, spandrel
from PIL import Image
m = spandrel.ModelLoader().load_from_file(sys.argv[1]).eval()
dev = 'mps' if torch.backends.mps.is_available() else 'cpu'
m = m.to(dev)
x = np.asarray(Image.open(sys.argv[2]).convert('RGB'), dtype=np.float32) / 255
t = torch.from_numpy(x).permute(2, 0, 1)[None].to(dev)
with torch.no_grad(): y = m(t)[0].clamp(0, 1).permute(1, 2, 0).cpu().numpy()
Image.fromarray((y * 255 + 0.5).astype(np.uint8)).save(sys.argv[3])
`);
const VECTOR = join(work, 'vector.py');
writeFileSync(VECTOR, `
import sys, struct, vtracer, resvg_py
w, h = struct.unpack('>II', open(sys.argv[1], 'rb').read(24)[16:24])
svg = vtracer.convert_image_to_svg_py(sys.argv[1], sys.argv[2] + '.svg', colormode='color',
  hierarchical='stacked', mode='spline', filter_speckle=4, color_precision=7, layer_difference=12,
  corner_threshold=60, length_threshold=4.0, max_iterations=10, splice_threshold=45, path_precision=3)
png = resvg_py.svg_to_bytes(svg_path=sys.argv[2] + '.svg', width=w, height=h)
open(sys.argv[2], 'wb').write(bytes(png))
`);

const ffScale = (filter) => (inPng, outPng) =>
  run(filter, 'ffmpeg', ['-y', '-v', 'error', '-i', inPng, '-vf', `format=rgb24,${filter}`, '-pix_fmt', 'rgb24', outPng]);
const matte = (id, scaler) => (src, dst) => buildSprite(src, dst, { id, run: scaler }, bins, SCALE);
const model = (id) => (src, dst) => generateVariant(src, dst, MODEL_BY_ID[id], true, bins, SCALE);
const outOf = (cand, frame) => join(OUT, 'img', cand, `${frame}.png`);

const CANDIDATES = [
  { id: 'nn', label: 'Nearest ×4 (source pixels)', group: 'reference', make: model('orig') },
  { id: 'shipped', label: 'Shipped today (per-layer Real-CUGAN)', group: 'reference', shipped: true },
  { id: 'cugan_c', label: 'Real-CUGAN conservative', group: 'neural', note: 'today\u2019s model, but on the composed frame', ok: has(bins.cugan), make: model('cugan_c') },
  { id: 'apisr', label: 'APISR ×4', group: 'neural', ok: has(bins.apisr), make: model('apisr') },
  { id: 'av3', label: 'Real-ESRGAN animevideov3', group: 'neural', ok: has(bins.esrgan), make: model('av3') },
  { id: 'anime', label: 'Real-ESRGAN x4plus-anime', group: 'neural', ok: has(bins.esrgan), make: model('anime') },
  { id: 'hfa2k', label: '4x HFA2k', group: 'neural', ok: has(bins.esrgan), make: model('hfa2k') },
  { id: 'waifu2x', label: 'waifu2x cunet (noise 0)', group: 'neural', ok: has(env.WAIFU2X_NCNN),
    make: matte('waifu2x', (i, o, s) => run('waifu2x', env.WAIFU2X_NCNN,
      ['-i', i, '-o', o, '-n', '0', '-s', String(s), '-m', join(dirname(env.WAIFU2X_NCNN), 'models-cunet'), '-f', 'png'])) },
  { id: 'animesharp', label: '4x-AnimeSharp', group: 'neural', ok: has(env.ANIMESHARP_PTH) && has(env.TORCH_PY),
    make: matte('animesharp', (i, o) => run('animesharp', env.TORCH_PY, [ANIMESHARP, env.ANIMESHARP_PTH, i, o],
      { env: { ...env, PYTHONPATH: env.TORCH_PYTHONPATH || '' } })) },
  { id: 'xbr', label: 'xBR ×4', group: 'pixel-art', make: matte('xbr', ffScale('xbr=4')) },
  { id: 'hqx', label: 'hq4x', group: 'pixel-art', make: matte('hqx', ffScale('hqx=4')) },
  { id: 'vector', label: 'vtracer splines (over xBR)', group: 'vector', ok: has(env.VTRACER_PY), after: ['xbr'],
    make: (src, dst, f) => run('vector', env.VTRACER_PY, [VECTOR, outOf('xbr', f), dst]) },
  { id: 'vector_cugan', label: 'vtracer splines (over Real-CUGAN)', group: 'vector', ok: has(env.VTRACER_PY), after: ['cugan_c'],
    make: (src, dst, f) => run('vector', env.VTRACER_PY, [VECTOR, outOf('cugan_c', f), dst]) },
  { id: 'as_smooth', label: 'AnimeSharp, smooth edge', group: 'AnimeSharp outline', after: ['animesharp'],
    note: 'source silhouette, model band kept, 4 px stroke',
    make: (src, dst, f) => restroke(outOf('animesharp', f), src, dst, { width: 4, refill: false }) },
  { id: 'as_stripped', label: 'AnimeSharp on outline-stripped source', group: 'AnimeSharp outline', ok: has(env.ANIMESHARP_PTH) && has(env.TORCH_PY),
    note: 'intermediate: the model never sees the outer outline',
    make: (src, dst, f) => {
      const s1 = join(OUT, 'stripped', `${f}.png`);
      mkdirSync(dirname(s1), { recursive: true });
      stripOutline(src, s1);
      CANDIDATES.find((c) => c.id === 'animesharp').make(s1, dst);
    } },
  { id: 'as_clean4', label: 'AnimeSharp, stripped + even 4 px outline', group: 'AnimeSharp outline', after: ['as_stripped'],
    make: (src, dst, f) => restroke(outOf('as_stripped', f), src, dst, { width: 4, refill: false }) },
  { id: 'as_clean6', label: 'AnimeSharp, stripped + even 6 px outline', group: 'AnimeSharp outline', after: ['as_stripped'],
    make: (src, dst, f) => restroke(outOf('as_stripped', f), src, dst, { width: 6, refill: false }) },
  { id: 'as_clean_olive', label: 'AnimeSharp, stripped + even 5 px source-colour outline', group: 'AnimeSharp outline', after: ['as_stripped'],
    make: (src, dst, f) => restroke(outOf('as_stripped', f), src, dst, { width: 5, refill: false, ink: 'source' }) },
  { id: 'cugan_rim', label: 'Real-CUGAN, even 5 px outline', group: 'uniform outline', after: ['cugan_c'],
    make: (src, dst, f) => restroke(outOf('cugan_c', f), src, dst, { width: 5 }) },
  { id: 'redraw', label: 'Generative redraw', group: 'redraw', redraw: true },
];

// ---- build -----------------------------------------------------------------
mkdirSync(join(OUT, 'src'), { recursive: true });
for (const f of FRAMES) compose(SRC, f.size, f.body, f.head, 'png', join(OUT, 'src', `${f.id}.png`));

const skipped = [];
const available = (id) => CANDIDATES.find((x) => x.id === id)?.ok !== false;
try {
  for (const c of CANDIDATES) {
    if (ONLY.length && !ONLY.includes(c.id) && !c.shipped) continue;
    if (!available(c.id) || (c.after || []).some((a) => !available(a))) { skipped.push(c.id); continue; }
    if (c.redraw) continue;
    mkdirSync(join(OUT, 'img', c.id), { recursive: true });
    const t0 = Date.now();
    let n = 0;
    for (const f of FRAMES) {
      const dst = outOf(c.id, f.id);
      if (!FORCE && existsSync(dst)) continue;
      if (c.shipped) compose(SHIPPED, f.size, f.body, f.head, 'webp', dst);
      else c.make(join(OUT, 'src', `${f.id}.png`), dst, f.id);
      n++;
    }
    console.log(`  ${c.id.padEnd(11)} ${n} built (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

// Generative redraws: whatever frames have one. They arrive at any size, keyed on a
// flat background, so they are fitted into the frame's ×4 box by the source's bbox.
const redrawDir = join(OUT, 'redraw');
const redrawn = existsSync(redrawDir) ? readdirSync(redrawDir).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4)) : [];

function bbox(rgba, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (rgba[(y * w + x) * 4 + 3] < 128) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
/** Key out the redraw's flat background (its corner colour), then stretch its
 *  silhouette onto the source silhouette's ×SCALE bounding box. */
function fitRedraw(frame) {
  const r = decodePngRgba(join(redrawDir, `${frame}.png`));
  // Alpha = how far a pixel is from magenta along the key's own axis (min(R,B) − G):
  // fish colours (orange, blue, red, white, dark outline) all score ≤ 0 there, while
  // anti-aliased edge pixels are a mix of the dark outline and the key.
  const key = [0, 1, 2].map((c) => r.rgba[c]);
  const keyM = Math.min(key[0], key[2]) - key[1];
  for (let i = 0; i < r.w * r.h; i++) {
    const o = i * 4;
    const m = (Math.min(r.rgba[o], r.rgba[o + 2]) - r.rgba[o + 1]) / keyM;
    const a = Math.min(1, Math.max(0, (1 - m - 0.08) / 0.84));
    // Unmix the key from the anti-aliased edge so it does not leave a magenta fringe.
    if (a > 0 && a < 1) for (let k = 0; k < 3; k++) {
      r.rgba[o + k] = Math.round(Math.min(255, Math.max(0, (r.rgba[o + k] - key[k] * (1 - a)) / a)));
    }
    r.rgba[o + 3] = Math.round(a * 255);
  }
  const rb = bbox(r.rgba, r.w, r.h);
  const src = decodePngRgba(join(OUT, 'src', `${frame}.png`));
  const sb = bbox(src.rgba, src.w, src.h);
  const tmp = mkdtempSync(join(tmpdir(), 'fishfit-'));
  try {
    const keyed = join(tmp, 'k.png'), fit = join(tmp, 'f.png');
    encodePngRgba(r.rgba, r.w, r.h, keyed);
    const tw = sb.w * SCALE, th = sb.h * SCALE;
    run('fit', 'ffmpeg', ['-y', '-v', 'error', '-i', keyed, '-vf',
      `crop=${rb.w}:${rb.h}:${rb.x}:${rb.y},scale=${tw}:${th}:flags=lanczos`, '-pix_fmt', 'rgba', fit]);
    const f = decodePngRgba(fit);
    const W = src.w * SCALE, H = src.h * SCALE, out = new Uint8Array(W * H * 4);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const s = (y * tw + x) * 4, d = ((y + sb.y * SCALE) * W + x + sb.x * SCALE) * 4;
      for (let k = 0; k < 4; k++) out[d + k] = f.rgba[s + k];
    }
    mkdirSync(join(OUT, 'img', 'redraw'), { recursive: true });
    encodePngRgba(out, W, H, outOf('redraw', frame));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
for (const f of redrawn) fitRedraw(f);

const present = CANDIDATES.filter((c) => c.redraw ? redrawn.length : existsSync(join(OUT, 'img', c.id)));
const data = {
  scale: SCALE,
  frames: FRAMES.map(({ id, size, seq, body, head }) => ({ id, size, seq, label: head ? `${body} + ${head}` : body })),
  candidates: present.map(({ id, label, group, note }) => ({ id, label, group, note: note || '' })),
  redrawn,
};
writeFileSync(join(OUT, 'index.html'), readFileSync(join(root, 'tools', 'fish-gallery.html'), 'utf8')
  .replace('/*DATA*/null', JSON.stringify(data)));
console.log(`gallery: ${join('tools', 'fish-gallery', 'index.html')}  (${present.length} candidates × ${FRAMES.length} frames)`);
if (skipped.length) console.log(`skipped (backend not configured): ${skipped.join(', ')}`);
