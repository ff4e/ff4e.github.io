// The Apple TV artwork in native/tvos/Assets.xcassets: the layered App Icon and the Top Shelf,
// both the iOS icon's picture, the gold emblem over a sunlit sea (`tools/emblem.mjs`, imported,
// not copied). It was on pure black for a while: the first icon's sea was a nearly flat dark
// blue, and on a TV's home row it read as a blue rounded rectangle (TestFlight build 4). The
// sea has light and shafts in it now, so it reads as a picture.
//
//   node native/tvos/make-art.mjs
//
// The icon is a layered stack, as tvOS requires: an opaque Back layer, the sea, and a Front
// layer holding only the emblem over transparency, so the focus parallax lifts the mark off
// the water. The mark fills most of the layer's height (its ring 86 % across; 62 % read as too
// small on a TV, build 5) but keeps a margin: tvOS enlarges a focused icon and crops its
// edges. The Top Shelf images (shown when the app is in the top row) are the same picture,
// the mark a little smaller against their height (70 %). The
// files keep the names and pixel sizes the catalog's Contents.json files name.
//
// Requires the repo's Playwright (a dev dependency already, for the UI suite).
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARK_DEF, SEA_DEF, emblem, sea } from '../../tools/emblem.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const brand = join(here, 'Assets.xcassets', 'App Icon & Top Shelf Image.brandassets');

/** A `w`×`h` picture: the sea (or, `water` false, transparency) with the emblem's ring `ring` × h across, centred. */
const doc = (w, h, water, ring) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
     <defs>${MARK_DEF}${SEA_DEF}</defs>
     ${water ? sea(0, 0, w, h) : ''}
     ${ring ? emblem(ring * h, w / 2, h / 2) : ''}
   </svg>`;

const ICON_RING = 0.86, SHELF_RING = 0.7;
const OUT = [];
for (const [stack, sizes] of [['App Icon', [[400, 240, '1x'], [800, 480, '2x']]], ['App Icon - App Store', [[1280, 768, '1x']]]]) {
  for (const [w, h, scale] of sizes) {
    const dir = join(brand, `${stack}.imagestack`);
    OUT.push({ path: join(dir, 'Back.imagestacklayer', 'Content.imageset', `back@${scale}.png`), w, h, svg: doc(w, h, true, 0), alpha: false });
    OUT.push({ path: join(dir, 'Front.imagestacklayer', 'Content.imageset', `front@${scale}.png`), w, h, svg: doc(w, h, false, ICON_RING), alpha: true });
  }
}
for (const [name, w, h] of [['Top Shelf Image', 1920, 720], ['Top Shelf Image Wide', 2320, 720]]) {
  for (const k of [1, 2]) {
    OUT.push({ path: join(brand, `${name}.imageset`, `shelf@${k}x.png`), w: w * k, h: h * k, svg: doc(w * k, h * k, true, SHELF_RING), alpha: false });
  }
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const { path, w, h, svg, alpha } of OUT) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(
    `<style>html,body{margin:0;padding:0;background:${alpha ? 'transparent' : '#000'}}svg{display:block;width:${w}px;height:${h}px}</style>${svg}`,
  );
  // Only a Front layer has an alpha channel: the Back layer and the Top Shelf must be opaque.
  writeFileSync(path, await page.screenshot({ omitBackground: alpha, type: 'png' }));
  console.log(`wrote ${relative(root, path)} (${w}×${h})`);
}
await browser.close();
