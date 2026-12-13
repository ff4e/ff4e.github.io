/**
 * The Google Play store listing's assets: the graphics, and screenshots for phones, tablets
 * and Android TV — rendered from the game itself, never hand-made.
 *
 *   node tools/build-play-assets.mjs --out DIR                  # everything
 *   node tools/build-play-assets.mjs --out DIR --only graphics  # or: phone, tablet, tv (comma-separated)
 *
 * DIR is the output folder; keep it outside the repository. What Play Console asks for
 * (Play Console help: "Add preview assets to showcase your app"), and what is made for it:
 *
 *   graphics/icon-512.png             512×512, 32-bit PNG — the launcher icon's picture
 *                                     (build-app-icon.mjs), square: Play rounds it itself
 *   graphics/feature-1024x500.png     exactly 1024×500, no alpha — the sea, the emblem, the name
 *   graphics/tv-banner-1280x720.png   1280×720 — the Android TV listing's banner, the launcher
 *                                     banner's picture (build-android-icons.mjs) at Play's size
 *   phone/*.png                       1920×1080 (16:9; Play: 2–8, each side 320–3840 px) — the
 *                                     web build at 640×360 CSS px ×3, a phone by deviceGate.ts
 *   tablet/*.png                      2560×1440 (16:9; Play: each side 1080–7680 px) — 1280×720 ×2
 *   tv/*.png                          1920×1080 — the Apple TV shots (native/tvos/store-assets.mjs,
 *                                     the same native host and remote legend Android TV runs),
 *                                     scaled down from 3840×2160: Play caps a screenshot at 8 MB
 *
 * Phone and tablet shots are the production build in Chromium with touch and an Android
 * user agent — the page the Android app's WebView loads, laid out by the same touch rules —
 * served the way the UI suite serves it (preview-server.mjs). Every run starts from a fresh
 * profile with English subtitles, so the output is the same every time. TV shots need the
 * native Mac build (native/README.md).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARK_DEF, SEA_DEF, emblem } from './build-app-icon.mjs';
import { buildApp, startPreview, stopPreview, urlFor } from './preview-server.mjs';
import { launchBrowser } from './ui-lib.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PARTS = ['graphics', 'phone', 'tablet', 'tv'];

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};
const outArg = opt('--out');
if (!outArg) {
  console.error('usage: node tools/build-play-assets.mjs --out DIR [--only graphics,phone,tablet,tv]');
  process.exit(2);
}
const OUT = resolve(outArg);
if (!relative(ROOT, OUT).startsWith('..')) {
  console.error(`--out ${OUT} is inside the repository; put the assets somewhere else`);
  process.exit(2);
}
const only = (opt('--only') ?? PARTS.join(',')).split(',');
for (const p of only) if (!PARTS.includes(p)) throw new Error(`--only: not one of ${PARTS.join(', ')}: ${p}`);

// ── The graphics ──────────────────────────────────────────────────────────────
// The iOS icon's proportions (build-android-icons.mjs): emblem weight 830 of 1024, the sea's
// glow reaching 78 % from a centre 34 % down.
const IOS_WEIGHT = 830 / 1024;
const mulish = readFileSync(join(ROOT, 'public', 'fonts', 'Mulish.ttf')).toString('base64');
const FONT = `<style>@font-face { font-family: Mulish; src: url(data:font/ttf;base64,${mulish}); }</style>`;

/** The sea and `body` on a `w`×`h` canvas. */
const seaDoc = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
     <defs>${MARK_DEF}${SEA_DEF(78, 34)}${FONT}</defs>
     <rect width="${w}" height="${h}" fill="#03070f"/><rect width="${w}" height="${h}" fill="url(#sea)"/>
     ${body}
   </svg>`;

/**
 * The emblem with the name beside it, on a `w`×`h` banner. Laid out from the left; `graphics()`
 * then centres the pair (`#pair`) on its measured box, so no font metric is guessed here.
 */
const banner = (w, h, mark, size, title) =>
  seaDoc(w, h, `<g id="pair">${emblem(mark / 1.05, mark / 2, h / 2)}
    <text x="${mark * 1.3}" y="${h / 2}" dominant-baseline="central" font-family="Mulish" font-weight="800"
          font-size="${size}" fill="url(#mark)">${title}</text></g>`);

const GRAPHICS = [
  { file: 'icon-512.png', w: 512, h: 512, alpha: true, doc: seaDoc(512, 512, emblem(IOS_WEIGHT * 512, 256, 256)) },
  { file: 'feature-1024x500.png', w: 1024, h: 500, alpha: false, doc: banner(1024, 500, 230, 76, 'Fish Fillets Forever') },
  { file: 'tv-banner-1280x720.png', w: 1280, h: 720, alpha: false, doc: banner(1280, 720, 300, 96, 'Fish Fillets') },
];

async function graphics(browser) {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const { file, w, h, alpha, doc } of GRAPHICS) {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${w}px;height:${h}px}</style>${doc}`);
    await page.evaluate(async (width) => {
      await document.fonts.ready;
      const pair = document.getElementById('pair');
      if (!pair) return;
      const box = pair.getBBox();
      pair.setAttribute('transform', `translate(${(width - box.width) / 2 - box.x} 0)`);
    }, w);
    write(join('graphics', file), await page.screenshot({ omitBackground: alpha, type: 'png' }));
  }
  await page.close();
}

// ── Phone and tablet screenshots ──────────────────────────────────────────────
/** Room numbers by name (src/data/roomTable.ts). */
const R = { PRVNI: 1, KUFRIK: 2, DRAKAR: 17, VITEJTE1: 21, TETRIS: 65, WIN: 68 };

/**
 * The shots, in the listing's order: the Apple TV listing's rooms (native/tvos/store-assets.mjs),
 * each `at` ms after the room has loaded — a moment a fish is talking.
 */
const SHOTS = [
  { file: '01-kufrik.png', room: R.KUFRIK, at: 6500 },
  { file: '02-drakar.png', room: R.DRAKAR, at: 3600 },
  { file: '03-vitejte1.png', room: R.VITEJTE1, at: 3000 },
  { file: '04-tetris.png', room: R.TETRIS, at: 5000 },
  { file: '05-prvni.png', room: R.PRVNI, at: 3000 },
  { file: '06-win.png', room: R.WIN, at: 6000 },
  { file: '07-map.png', map: true, at: 1500 },
];

/** The rooms a third of the way in: what the map shot shows as solved (as the TV one does). */
const MAP_SOLVED = Array.from({ length: 23 }, (_, i) => i + 1);

const ANDROID_UA = {
  phone: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  tablet: 'Mozilla/5.0 (Linux; Android 15; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
const DEVICES = {
  phone: { viewport: { width: 640, height: 360 }, deviceScaleFactor: 3 },
  tablet: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 },
};

async function touchShots(browser, port, kind) {
  for (const shot of SHOTS) {
    // A fresh context a shot: nothing one room leaves behind (a save, a setting) reaches the next.
    const ctx = await browser.newContext({
      ...DEVICES[kind], hasTouch: true, isMobile: true, userAgent: ANDROID_UA[kind], locale: 'en-US',
    });
    await ctx.addInitScript((solved) => {
      localStorage.setItem('ff.options', JSON.stringify({ introSeen: true, subtitles: 'en' }));
      localStorage.setItem('ff.solved', JSON.stringify(solved));
    }, shot.map ? MAP_SOLVED : []);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(60000);
    await page.goto(urlFor(port), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ff !== undefined);
    if (shot.map) await page.evaluate(() => window.__ff.showMap());
    else await page.evaluate((n) => window.__ff.enterRoomAwait(n), shot.room);
    await page.waitForTimeout(shot.at);
    if (errors.length) throw new Error(`${kind} ${shot.file}: the page threw: ${errors.join('; ')}`);
    write(join(kind, shot.file), await page.screenshot({ type: 'png' }));
    await ctx.close();
  }
}

// ── TV screenshots ────────────────────────────────────────────────────────────
function tvShots() {
  const tmp = mkdtempSync(join(tmpdir(), 'ff4e-play-tv-'));
  try {
    execFileSync('node', [join(ROOT, 'native', 'tvos', 'store-assets.mjs'), '--out', tmp, '--only', 'shots'], { stdio: 'inherit' });
    mkdirSync(join(OUT, 'tv'), { recursive: true });
    for (const f of readdirSync(tmp).filter((f) => f.endsWith('.png')).sort()) {
      execFileSync('sips', ['-z', '1080', '1920', join(tmp, f), '--out', join(OUT, 'tv', f)], { stdio: 'ignore' });
      console.log(`wrote tv/${f} (1920x1080)`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function write(rel, png) {
  mkdirSync(dirname(join(OUT, rel)), { recursive: true });
  writeFileSync(join(OUT, rel), png);
  if (png.length > 8 * 1024 * 1024) throw new Error(`${rel} is ${png.length} bytes: Play takes 8 MB at most`);
  console.log(`wrote ${rel}`);
}

const browser = await launchBrowser({ gl: true });
try {
  if (only.includes('graphics')) await graphics(browser);
  const touch = only.filter((k) => k === 'phone' || k === 'tablet');
  if (touch.length) {
    await buildApp((m) => console.log(m));
    const port = await startPreview({ log: (m) => console.log(m) });
    try {
      for (const kind of touch) await touchShots(browser, port, kind);
    } finally {
      stopPreview();
    }
  }
} finally {
  await browser.close();
}
if (only.includes('tv')) tvShots();
console.log(`Play listing assets in ${OUT}`);
