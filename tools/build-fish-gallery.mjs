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
//   transplant AnimeSharp's fill and inner lines inside Real-CUGAN's outline and silhouette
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

// ---- outline transplant ------------------------------------------------------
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
function sourceOutline(src) {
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
function transplantOutline(fillPng, linePng, srcPng, outPng, { margin = 1, feather = 1 } = {}) {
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
  { id: 'as_cugan_line', label: 'AnimeSharp inside Real-CUGAN outline', group: 'outline transplant', after: ['animesharp', 'cugan_c'],
    note: 'outline + silhouette: Real-CUGAN on the composed frame',
    make: (src, dst, f) => transplantOutline(outOf('animesharp', f), outOf('cugan_c', f), src, dst) },
  { id: 'as_shipped_line', label: 'AnimeSharp inside shipped outline', group: 'outline transplant', after: ['animesharp'],
    note: 'outline + silhouette: exactly today’s shipped art',
    make: (src, dst, f) => transplantOutline(outOf('animesharp', f), outOf('shipped', f), src, dst) },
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
