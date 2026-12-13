// Build the Android launcher icon and launch-screen icon from the same vector emblem as the
// iOS icon (`tools/build-app-icon.mjs`, whose reconstruction is imported, not copied), and
// write them into the Android project's resources.
//
//   node tools/build-android-icons.mjs
//
// Outputs (all committed, so a normal build needs neither Playwright nor this script), for
// each density bucket mdpi/hdpi/xhdpi/xxhdpi/xxxhdpi (1x, 1.5x, 2x, 3x, 4x):
//
//   mipmap-*/ic_launcher_background.png   108 dp, the iOS icon's sea, opaque
//   mipmap-*/ic_launcher_foreground.png   108 dp, the gold emblem over transparency
//   mipmap-*/ic_launcher_monochrome.png   108 dp, the emblem in white, for themed icons
//   mipmap-*/ic_launcher.png               48 dp, the whole icon on a rounded square
//   mipmap-*/ic_launcher_round.png         48 dp, the whole icon in a circle
//   drawable-*/splash_icon.png            288 dp, the emblem for the launch screen
//   android/tv/.../drawable-xhdpi/tv_banner.png   320×180 px, the Android TV launcher's banner (the TV module's)
//
// ── Why these proportions ─────────────────────────────────────────────────────
// An adaptive icon is a 108 dp square of which a launcher shows the middle 72 dp, cut to
// its own shape; only a 66 dp circle in the middle is certain to survive every mask. The
// iOS icon's composition is laid over that visible 72 dp — the emblem at the same weight
// relative to the tile (830 of 1024), which puts its ring about 60 dp across, inside the
// 66 dp circle, and the sea's glow scaled and moved to match — so the two icons are the same
// picture. The two layers are separate so the launcher's parallax and press animations
// move the emblem over the sea, as on tvOS. API 24-25 launchers, which predate adaptive
// icons, get the flattened 48 dp icon.
//
// The launch screen is Android 12's: the icon on `windowSplashScreenBackground`, which is
// `#101018`, the colour `index.html` comes up in (`SPLASH_BG`) — the iOS launch image's
// picture. Its icon is a 288 dp square of which a 192 dp circle shows; the ring is drawn
// about 140 dp across, near the iOS launch image's 139 pt on a phone.
//
// The TV banner is what Android TV's launcher shows for an app: Google Play wants it 320×180
// at xhdpi, with the app's name on it. The icon's sea, the emblem at the left, and the
// launcher name ("Fish Fillets", strings.xml) in Mulish, the face the TV menus are set in.
//
// Requires the repo's Playwright (a dev dependency already, for the UI suite).
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARK_DEF, SEA_DEF, emblem } from './build-app-icon.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RES = join(ROOT, 'android', 'app', 'src', 'main', 'res');
const DENSITIES = [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]];

// The iOS icon (build-app-icon.mjs `OUTPUTS`): emblem weight 830 of 1024, the sea's glow
// reaching 78 % from a centre 34 % down.
const IOS_WEIGHT = 830 / 1024;
const IOS_SEA_R = 78;
const IOS_SEA_Y = 34;

// The adaptive icon's visible 72 dp, inside its 108 dp layer.
const LAYER = 108;
const VISIBLE = 72;
const INSET = (LAYER - VISIBLE) / 2;

const WHITE_MARK = `
  <linearGradient id="mark"><stop offset="0%" stop-color="#fff"/><stop offset="100%" stop-color="#fff"/></linearGradient>`;

/** An SVG document `side` px square: `defs`, then `body`, all in that many px. */
const svg = (side, defs, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}"><defs>${defs}</defs>${body}</svg>`;

/** The sea, the iOS icon's, laid over the visible part of a `side`-px adaptive layer. */
function sea(side) {
  const r = (IOS_SEA_R * VISIBLE) / LAYER;
  const y = ((INSET + (IOS_SEA_Y / 100) * VISIBLE) / LAYER) * 100;
  return svg(side, SEA_DEF(r.toFixed(2), y.toFixed(2)),
    `<rect width="${side}" height="${side}" fill="#03070f"/><rect width="${side}" height="${side}" fill="url(#sea)"/>`);
}

/** The emblem alone, at the iOS icon's weight relative to the visible part of the layer. */
const mark = (side, defs) => svg(side, defs, emblem(IOS_WEIGHT * VISIBLE * (side / LAYER), side / 2, side / 2));

/** The whole iOS icon, flattened, clipped to a rounded square or a circle. */
function legacy(side, round) {
  const clip = round
    ? `<clipPath id="c"><circle cx="${side / 2}" cy="${side / 2}" r="${side / 2}"/></clipPath>`
    : `<clipPath id="c"><rect width="${side}" height="${side}" rx="${side * 0.18}"/></clipPath>`;
  return svg(side, `${MARK_DEF}${SEA_DEF(IOS_SEA_R, IOS_SEA_Y)}${clip}`,
    `<g clip-path="url(#c)"><rect width="${side}" height="${side}" fill="#03070f"/>` +
    `<rect width="${side}" height="${side}" fill="url(#sea)"/>${emblem(IOS_WEIGHT * side, side / 2, side / 2)}</g>`);
}

const SPLASH = 288;
const SPLASH_WEIGHT = 135; // dp: the ring comes out about 140 dp across

const OUT = [];
for (const [bucket, scale] of DENSITIES) {
  const layer = LAYER * scale;
  const icon = 48 * scale;
  const mip = join(RES, `mipmap-${bucket}`);
  OUT.push({ path: join(mip, 'ic_launcher_background.png'), side: layer, doc: sea(layer), alpha: false });
  OUT.push({ path: join(mip, 'ic_launcher_foreground.png'), side: layer, doc: mark(layer, MARK_DEF), alpha: true });
  OUT.push({ path: join(mip, 'ic_launcher_monochrome.png'), side: layer, doc: mark(layer, WHITE_MARK), alpha: true });
  OUT.push({ path: join(mip, 'ic_launcher.png'), side: icon, doc: legacy(icon, false), alpha: true });
  OUT.push({ path: join(mip, 'ic_launcher_round.png'), side: icon, doc: legacy(icon, true), alpha: true });
  const splash = SPLASH * scale;
  OUT.push({
    path: join(RES, `drawable-${bucket}`, 'splash_icon.png'),
    side: splash,
    doc: svg(splash, MARK_DEF, emblem(SPLASH_WEIGHT * scale, splash / 2, splash / 2)),
    alpha: true,
  });
}

const BANNER_W = 320, BANNER_H = 180;
const mulish = readFileSync(join(ROOT, 'public', 'fonts', 'Mulish.ttf')).toString('base64');
OUT.push({
  path: join(ROOT, 'android', 'tv', 'src', 'main', 'res', 'drawable-xhdpi', 'tv_banner.png'),
  side: BANNER_W,
  height: BANNER_H,
  alpha: false,
  doc: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BANNER_W} ${BANNER_H}">
    <defs>${MARK_DEF}${SEA_DEF(IOS_SEA_R, IOS_SEA_Y)}
      <style>@font-face { font-family: Mulish; src: url(data:font/ttf;base64,${mulish}); }</style></defs>
    <rect width="${BANNER_W}" height="${BANNER_H}" fill="#03070f"/>
    <rect width="${BANNER_W}" height="${BANNER_H}" fill="url(#sea)"/>
    ${emblem(96, 78, BANNER_H / 2)}
    <text x="138" y="${BANNER_H / 2}" dominant-baseline="central" font-family="Mulish" font-weight="800"
          font-size="27" fill="url(#mark)">Fish Fillets</text>
  </svg>`,
});

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const { path, side, height = side, doc, alpha } of OUT) {
  await page.setViewportSize({ width: side, height });
  await page.setContent(
    `<style>html,body{margin:0;padding:0;background:transparent}svg{display:block;width:${side}px;height:${height}px}</style>${doc}`,
  );
  await page.evaluate(() => document.fonts.ready);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, await page.screenshot({ omitBackground: alpha, type: 'png' }));
  console.log(`wrote ${relative(ROOT, path)} (${side}x${height})`);
}
await browser.close();
