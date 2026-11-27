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
//   outline    a candidate's outer outline replaced: potrace traces the coloured shape and
//              one vector stroke of fixed width is drawn along it
//   redraw     generative redraws dropped in tools/fish-gallery/redraw/<frame>.png
//
// Every raster candidate goes through the Studio's own matte pipeline (buildSprite: colour
// and alpha upscaled separately), so the comparison is like-for-like with what ships.
//
// Env (a candidate whose backend is missing is skipped, not fatal):
//   REALESRGAN_NCNN, REALCUGAN_NCNN, APISR_CLI   as for tools/studio
//   WAIFU2X_NCNN                                waifu2x-ncnn-vulkan binary (models-cunet beside it)
//   ANIMESHARP_PTH, TORCH_PY [, TORCH_PYTHONPATH]  4x-AnimeSharp weights + a python with torch+spandrel
//   VTRACER_PY                                  a python with vtracer + resvg_py (potrace on PATH)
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

// ---- outline -------------------------------------------------------------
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
/**
 * The fish's VISIBLE shape at 1×: its coloured (not near-black) pixels plus everything they
 * enclose (eyes, lips, inner lines). The source's opaque dark areas outside that are
 * outline/shadow of uneven width, 1–4 px; leaving them out lets one stroke replace them.
 */
function fillShape(src) {
  const { rgba, w, h } = src, N = w * h, fill = new Uint8Array(N), out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    // The outline is near-black in both fish; dark reds/blues are shading and stay fill.
    fill[i] = rgba[i * 4 + 3] >= 128 && Math.max(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]) >= 40 ? 1 : 0;
  }
  // Flood the non-fill from the frame border (4-connected): what it cannot reach is enclosed.
  const stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const i = stack.pop();
    if (out[i] || fill[i]) continue;
    out[i] = 1;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < N - w) stack.push(i + w);
  }
  const shape = new Uint8Array(N);
  for (let i = 0; i < N; i++) shape[i] = out[i] ? 0 : 1;
  return shape;
}

/**
 * Replace a candidate's OUTER outline. The silhouette is fillShape() traced by potrace
 * (Bézier curves with corner detection), and the outline is a real vector stroke of
 * exactly `width` px straddling its edge; the model contributes fill and inner lines.
 * `ink` is 'model' (the model's own line colour, so outer and inner lines match) or
 * 'source' (the original art's outline colour).
 */
function vectorStroke(inPng, srcPng, outPng, { width, ink = 'model', alphamax = '0.8' }) {
  const im = decodePngRgba(inPng), { w, h, rgba } = im;
  const src = decodePngRgba(srcPng), scale = w / src.w, P = 2, pw = src.w + 2 * P, ph = src.h + 2 * P;
  const tmp = mkdtempSync(join(tmpdir(), 'fishvec-'));
  try {
    const mask = fillShape(src);
    let pbm = `P1\n${pw} ${ph}\n`;
    for (let y = 0; y < ph; y++) {
      const row = [];
      for (let x = 0; x < pw; x++) {
        const sx = x - P, sy = y - P;
        const inS = sx >= 0 && sy >= 0 && sx < src.w && sy < src.h && mask[sy * src.w + sx];
        row.push(inS ? 1 : 0);
      }
      pbm += row.join(' ') + '\n';
    }
    const pbmP = join(tmp, 'm.pbm'), fillP = join(tmp, 'fill.png'), lineP = join(tmp, 'line.png');
    writeFileSync(pbmP, pbm);
    run('silhouette', env.VTRACER_PY, [SILHOUETTE, pbmP, fillP, lineP, src.w, src.h, scale, P, width, alphamax].map(String));
    const fill = decodePngRgba(fillP).rgba, line = decodePngRgba(lineP).rgba, N = w * h;
    const luma = (i) => 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    let colour;
    if (ink === 'source') colour = rimColour(src);
    else {
      const dark = [];
      for (let i = 0; i < N; i++) if (fill[i * 4 + 3] === 255 && !line[i * 4 + 3] && luma(i) < 45) dark.push(i);
      colour = dark.length
        ? [0, 1, 2].map((c) => Math.round(dark.reduce((s, i) => s + rgba[i * 4 + c], 0) / dark.length))
        : [16, 16, 16];
    }
    for (let i = 0; i < N; i++) {
      const c = line[i * 4 + 3] / 255;
      for (let k = 0; k < 3; k++) rgba[i * 4 + k] = Math.round(colour[k] * c + rgba[i * 4 + k] * (1 - c));
      rgba[i * 4 + 3] = Math.max(fill[i * 4 + 3], line[i * 4 + 3]);
    }
    encodePngRgba(rgba, w, h, outPng);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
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

const SILHOUETTE = join(work, 'silhouette.py');
writeFileSync(SILHOUETTE, `
import sys, re, subprocess, resvg_py
pbm, out_fill, out_stroke, w, h, scale, pad, stroke, alphamax = sys.argv[1:10]
w, h, scale, pad, stroke = int(w), int(h), int(scale), int(pad), float(stroke)
svg = subprocess.run(['potrace', '-s', '--flat', '-a', alphamax, '-t', '2', '-o', '-', pbm],
                     check=True, capture_output=True, text=True).stdout
g = re.search(r'<g transform="([^"]+)"[^>]*>(.*?)</g>', svg, re.S)
paths = ''.join(re.findall(r'd="([^"]+)"', g.group(2)))
head = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w*scale}" height="{h*scale}" viewBox="{pad} {pad} {w} {h}">'
tf = g.group(1)
fill = f'{head}<g transform="{tf}"><path d="{paths}" fill="#fff" fill-rule="evenodd"/></g></svg>'
# A centred stroke: the outline straddles the shape's edge, as the original's does.
line = (f'{head}<g transform="{tf}"><path d="{paths}" fill="none" stroke="#fff" '
        f'stroke-width="{stroke / scale / 0.1}" stroke-linejoin="round"/></g></svg>')
for svg_s, out in ((fill, out_fill), (line, out_stroke)):
    open(out, 'wb').write(bytes(resvg_py.svg_to_bytes(svg_string=svg_s, width=w*scale, height=h*scale)))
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
  { id: 'as_shape6', label: 'AnimeSharp + potrace fill shape, 6 px outline', group: 'potrace outline', ok: has(env.VTRACER_PY), after: ['animesharp'],
    note: 'shape = coloured pixels; outline straddles its edge',
    make: (src, dst, f) => vectorStroke(outOf('animesharp', f), src, dst, { width: 6, shape: 'fill' }) },
  { id: 'as_shape8', label: 'AnimeSharp + potrace fill shape, 8 px outline', group: 'potrace outline', ok: has(env.VTRACER_PY), after: ['animesharp'],
    make: (src, dst, f) => vectorStroke(outOf('animesharp', f), src, dst, { width: 8, shape: 'fill' }) },
  { id: 'as_shape_olive', label: 'AnimeSharp + potrace fill shape, 7 px source-colour outline', group: 'potrace outline', ok: has(env.VTRACER_PY), after: ['animesharp'],
    make: (src, dst, f) => vectorStroke(outOf('animesharp', f), src, dst, { width: 7, shape: 'fill', ink: 'source' }) },
  { id: 'cugan_rim', label: 'Real-CUGAN + potrace fill shape, 6 px outline', group: 'potrace outline', after: ['cugan_c'],
    ok: has(env.VTRACER_PY),
    make: (src, dst, f) => vectorStroke(outOf('cugan_c', f), src, dst, { width: 6 }) },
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
