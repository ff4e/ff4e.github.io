// Build the iOS app icon, the iOS launch image and the browser icons from the game's emblem
// (`tools/emblem.mjs`), and write them straight to where they ship from.
//
// Outputs (all committed, so a normal build needs neither Playwright nor this script):
//   ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png   1024x1024, opaque
//                                         (also the desktop app's: desktop/package.json)
//   ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png    2732x2732, opaque
//   public/app-icon.png           180x180, the app icon, for the about pages
//   public/apple-touch-icon.png   180x180, the app icon, for a page saved to a home screen
//   public/favicon.ico            16, 32 and 48 px, for the browser's tab
//
// Requires the repo's Playwright (a dev dependency already, for the UI suite).
// Usage: `node tools/build-app-icon.mjs`
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_RING, MARK_DEF, SEA_DEF, emblem, sea, tinyEmblem } from './emblem.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CATALOG = join(ROOT, 'ios', 'App', 'App', 'Assets.xcassets');
const PUBLIC = join(ROOT, 'public');

const doc = (side, defs, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}"><defs>${defs}</defs>${body}</svg>`;

const icon = (side) =>
  doc(side, MARK_DEF + SEA_DEF, sea(0, 0, side, side) + emblem(ICON_RING * side, side / 2, side / 2));

// ── The launch image ──────────────────────────────────────────────────────────
// The same emblem, centred on the colour the page itself comes up in.
//
// It used to be `public/cover.webp` on black — the game's own first screen, drawn here so
// that the handover from the system launch image to the web view would be invisible. Two
// things sank that:
//
//   - the cover carries ALTAR's `FILLETS` wordmark. The launch image is the first thing
//     App Store review sees, and Guideline 4.1(c) is about exactly that. The icon avoids
//     the wordmark deliberately; the launch image cannot quietly not.
//   - the handover was not invisible anyway. `#intro-cover` starts `hidden`, so the web
//     view's first paint is the loading overlay on `#101018` — not the cover art.
//
// So match what the web view really draws first: `body`'s own background, and the mark the
// player just tapped on the home screen, which is the more useful thing to say while a
// bundle boots.
//
// Centring also settles the geometry the cover could never get right. `scaleAspectFill`
// scales a square image by `max(w, h) / 2732`, which is the SAME factor in both orientations
// of one device — so a centred mark is identical in size portrait and landscape. The cover
// was placed from a portrait reference (402 x 874 pt) and came out about half the intended
// width in landscape, which is the orientation this game is played in.
//
// 435 puts the ring about 139 pt across on that phone (435 px * 874 / 2732), a third of the
// screen's short side, either way up.
const SPLASH_BG = '#101018'; // index.html: `body { background: #101018 }`

// One file serves every scale: the imageset is single-scale, because three copies of the
// same square would be three copies of the same bytes.
const splash = (side) =>
  doc(side, MARK_DEF, `<rect width="${side}" height="${side}" fill="${SPLASH_BG}"/>${emblem(435, side / 2, side / 2)}`);

// ── The tab icon ──────────────────────────────────────────────────────────────
// Not the app icon scaled down: a tile's margin costs pixels a tab does not have. It is the
// medal alone, the ring at the very edge and the sea inside it, transparent outside. The mark
// is redrawn for each size: heavier and without its relief at 32, simplified at 16.
const FAVICON = [
  { side: 16, mark: tinyEmblem(16, 8, 8) },
  { side: 32, mark: emblem(32, 16, 16, { weight: 1.2, relief: false }) },
  { side: 48, mark: emblem(48, 24, 24) },
];
const medal = ({ side, mark }) =>
  doc(side, `${MARK_DEF}${SEA_DEF}<clipPath id="c"><circle cx="${side / 2}" cy="${side / 2}" r="${side * 0.48}"/></clipPath>`,
    `<g clip-path="url(#c)">${sea(0, 0, side, side)}</g>${mark}`);

/** An .ico holding `images` (`{ side, png }`) as PNGs, which every browser since IE 11 reads. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ side, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(side, at);
    head.writeUInt8(side, at + 1);
    head.writeUInt16LE(1, at + 4); // colour planes
    head.writeUInt16LE(32, at + 6); // bits per pixel
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(({ png }) => png)]);
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(side, svg, transparent) {
  await page.setViewportSize({ width: side, height: side });
  await page.setContent(
    `<style>html,body{margin:0;padding:0;background:${transparent ? 'transparent' : '#000'}}svg{display:block;width:${side}px;height:${side}px}</style>${svg}`,
  );
  return page.screenshot({ omitBackground: transparent, type: 'png' });
}
function write(path, data, what) {
  writeFileSync(path, data);
  console.log(`wrote ${relative(ROOT, path)} (${what})`);
}

// No alpha in these: App Store Connect rejects an icon with a transparent channel.
for (const [path, side, svg] of [
  [join(CATALOG, 'AppIcon.appiconset', 'AppIcon-512@2x.png'), 1024, icon],
  [join(CATALOG, 'Splash.imageset', 'splash-2732x2732.png'), 2732, splash],
  [join(PUBLIC, 'app-icon.png'), 180, icon],
  [join(PUBLIC, 'apple-touch-icon.png'), 180, icon],
]) {
  write(path, await render(side, svg(side), false), `${side}x${side}`);
}
const tabs = [];
for (const size of FAVICON) tabs.push({ side: size.side, png: await render(size.side, medal(size), true) });
write(join(PUBLIC, 'favicon.ico'), ico(tabs), FAVICON.map(({ side }) => side).join(', '));
await browser.close();
