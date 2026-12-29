// The game's gold emblem and the sea it hangs in, as SVG markup: the one drawing behind the
// app icons, the launch screens, the store graphics and the browser icons. Pure — importing
// this renders nothing and needs no browser.
//
//   tools/build-app-icon.mjs       iOS icon (the desktop app's too), iOS launch image, web icons
//   tools/build-android-icons.mjs  Android launcher icon, launch screen, Android TV banner
//   tools/build-play-assets.mjs    the Google Play listing's graphics
//   native/tvos/make-art.mjs       Apple TV icon and Top Shelf
//
// ── Why a reconstruction rather than an image ─────────────────────────────────
// The emblem exists in this repo only as artwork: `public/cover.webp` carries it inside a
// 2200x528 title splash, over near-black underwater photography, in dark blue line art. None
// of that survives being blown up to 1024. The mark is a ring, one ribbon and a dot, so it is
// cheaper and far cleaner to state them.
//
// The fish is measured off that artwork, not guessed: its strokes isolated by blueness, then
// read as ink runs down columns 12 px apart. Every number in `RIBBON` is in the artwork's
// pixels, relative to the ring's centre (382, 301.5), whose outer radius there is 179:
//
//     nose        x -144, a point, clear of the ring
//     body        half-height 68 at its widest (x -41), 35 at x 38
//     joint       x 73, where the two body lines CROSS and run straight on, at 45 degrees,
//     tail        to (123, +-50), closed by a vertical trailing edge with sharp corners
//
// So the original is a single ribbon that crosses itself once, and it is drawn as one path
// here. An earlier version drew the body and the tail as separate strokes. Each was then
// painted with its own copy of the gradient, so a bright cap sat on a dark stroke wherever two
// of them met: visible lines across the nose and the tail joint.
//
// Two things are deliberately not the artwork's. The strokes are heavier (it has 18 px on a
// 358 px ring, which vanishes at home-screen size), and the fish is scaled down slightly to
// keep the same clearance inside the thicker ring.
//
// ── What this is, legally ─────────────────────────────────────────────────────
// This is ALTAR's mark for the game, re-drawn. The game data was released by ALTAR under
// the GPL in 2002 and the FFNG data package carries the artwork under GPLv2 with no logo
// exception, so copying it is licensed. Trademark is a separate question that the GPL does
// not answer, and Apple's Guideline 4.1(c) is a brand rule rather than a licence one — a
// reviewer can refuse a mark that reads as another company's however the copy is licensed.
// Martin decided on 2026-09-06 to ship the emblem with that risk accepted. Consequence to
// keep: the App Store description has to carry the ALTAR credit, the GPL line and a source
// URL, the same way the boot splash already does.

// ── The emblem ────────────────────────────────────────────────────────────────
// Drawn in units of the 1024 px icon, centred on (0, 0), and scaled from there.

const RING_D = 860; // outer diameter
export const ICON_RING = RING_D / 1024; // the ring's share of an icon's side
const RING_W = 66;
const LINE_W = 54;
const EYE_R = 31;
const FISH = 2.15; // artwork px -> icon units

const at = (x, y) => `${(x * FISH).toFixed(1)} ${(y * FISH).toFixed(1)}`;
const RIBBON =
  `M ${at(-144, 0)} C ${at(-129, -33)}, ${at(-89, -68)}, ${at(-41, -68)} ` +
  `C ${at(1, -68)}, ${at(38, -35)}, ${at(73, 0)} L ${at(123, 50)} L ${at(123, -50)} L ${at(73, 0)} ` +
  `C ${at(38, 35)}, ${at(1, 68)}, ${at(-41, 68)} C ${at(-89, 68)}, ${at(-129, 33)}, ${at(-144, 0)} Z`;

/**
 * The emblem, its ring `ring` px across, centred on (cx, cy). Needs `MARK_DEF` in the
 * document's defs. `flat` paints it in one colour with no relief (Android's themed icon);
 * `weight` thickens every stroke, for icons too small to hold the real ones.
 */
export function emblem(ring, cx, cy, { flat, weight = 1, relief = !flat } = {}) {
  const paint = flat ?? 'url(#mark)';
  const ringW = RING_W * weight;
  return `
    <g transform="translate(${cx} ${cy}) scale(${ring / RING_D})"${relief ? ' filter="url(#relief)"' : ''}>
      <circle r="${(RING_D - ringW) / 2}" fill="none" stroke="${paint}" stroke-width="${ringW}"/>
      <path d="${RIBBON}" fill="none" stroke="${paint}" stroke-width="${LINE_W * weight}"
            stroke-linejoin="miter" stroke-miterlimit="4"/>
      <circle cx="${-95 * FISH}" cy="${-10 * FISH}" r="${EYE_R * weight}" fill="${paint}"/>
    </g>`;
}

/**
 * The emblem for a 16 px tab icon, over the plain dark water it needs to read. An outline has
 * no room there: its strokes and the gaps between them are both under a pixel, and the tail
 * runs into the ring. So the fish is filled in, a little smaller, with the eye cut out of it.
 */
export function tinyEmblem(ring, cx, cy) {
  const ringW = RING_W * 1.25;
  return `
    <g transform="translate(${cx} ${cy}) scale(${ring / RING_D})">
      <circle r="${(RING_D - ringW) / 2}" fill="${WATER}" stroke="url(#mark)" stroke-width="${ringW}"/>
      <g transform="scale(.9)">
        <path d="${RIBBON}" fill="url(#mark)" stroke="url(#mark)" stroke-width="${LINE_W * 1.25}"
              stroke-linejoin="miter" stroke-miterlimit="4"/>
        <circle cx="${-95 * FISH}" cy="${-10 * FISH}" r="${EYE_R * 1.25}" fill="${WATER}"/>
      </g>
    </g>`;
}
const WATER = '#0a2443';

// Gold, sampled off a capture of the emblem in the game: brightest at the top of the ring,
// #e6a408 underneath. The title art is blue rather than gold, and a cyan ramp drawn from it
// was tried and rejected: the art's own emblem sampled at #000049..#021c6c with only its rim
// catching light, so anything legible at home-screen size on a dark tile has to be invented
// rather than taken.
const GOLD = `<stop offset="0" stop-color="#ffe97a"/><stop offset=".4" stop-color="#fcc81c"/>
    <stop offset="1" stop-color="#d48a06"/>`;

// `mark` is in the emblem's own units, not each shape's bounding box: one light over the whole
// mark, so no stroke restarts it. `gold` is the same ramp for lettering beside the emblem.
//
// `relief` is the bevel the title's lettering has: a highlight inside the edges that face the
// light at the upper left, a brown shade inside the ones that face away, a soft shadow behind.
// Its lengths are in the emblem's units too, so it scales with the mark.
export const MARK_DEF = `
  <linearGradient id="mark" gradientUnits="userSpaceOnUse" x1="-182" y1="-430" x2="128" y2="430">${GOLD}</linearGradient>
  <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">${GOLD}</linearGradient>
  <filter id="relief" filterUnits="userSpaceOnUse" x="-512" y="-512" width="1024" height="1024"
          color-interpolation-filters="sRGB">
    <feComponentTransfer in="SourceAlpha" result="outside"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>
    <feOffset in="outside" dx="7" dy="10"/><feGaussianBlur stdDeviation="6"/>
    <feComposite in2="SourceAlpha" operator="in" result="lit"/>
    <feFlood flood-color="#fffce0" flood-opacity=".95"/><feComposite in2="lit" operator="in" result="highlight"/>
    <feOffset in="outside" dx="-8" dy="-11"/><feGaussianBlur stdDeviation="8"/>
    <feComposite in2="SourceAlpha" operator="in" result="unlit"/>
    <feFlood flood-color="#7a3d00" flood-opacity=".85"/><feComposite in2="unlit" operator="in" result="shade"/>
    <feGaussianBlur in="SourceAlpha" stdDeviation="14"/><feOffset dx="6" dy="16" result="behind"/>
    <feFlood flood-color="#000" flood-opacity=".6"/><feComposite in2="behind" operator="in" result="shadow"/>
    <feMerge>
      <feMergeNode in="shadow"/><feMergeNode in="SourceGraphic"/>
      <feMergeNode in="shade"/><feMergeNode in="highlight"/>
    </feMerge>
  </filter>`;

// ── The sea ───────────────────────────────────────────────────────────────────
// Water lit from the surface, with shafts of light. Also in the 1024 px icon's units.

export const SEA_DEF = `
  <radialGradient id="sea" gradientUnits="userSpaceOnUse" cx="400" cy="-60" r="1200">
    <stop offset="0" stop-color="#2f86a8"/><stop offset=".3" stop-color="#155072"/>
    <stop offset=".62" stop-color="#0a2443"/><stop offset="1" stop-color="#040b1a"/>
  </radialGradient>
  <linearGradient id="shaft" gradientUnits="userSpaceOnUse" x1="0" y1="-40" x2="0" y2="900">
    <stop offset="0" stop-color="#bff4ff" stop-opacity=".3"/><stop offset="1" stop-color="#bff4ff" stop-opacity="0"/>
  </linearGradient>
  <filter id="soft" filterUnits="userSpaceOnUse" x="-512" y="-512" width="2048" height="2048">
    <feGaussianBlur stdDeviation="16"/>
  </filter>`;

// Each shaft's left edge and width at y -40, just above the icon, and at y 900, where it has
// faded out. They are drawn from y -320 so that a picture with room around the icon's own
// square (Android's adaptive layer) has light in that margin too.
const SHAFTS = [
  [250, 60, -230, 170],
  [360, 40, 10, 130],
  [440, 70, 230, 210],
  [560, 36, 520, 150],
  [650, 50, 800, 210],
];
const TOP = -320;
const shaft = ([x0, w0, x1, w1]) => {
  const t = (TOP + 40) / 940;
  const x = x0 + (x1 - x0) * t;
  const w = w0 + (w1 - w0) * t;
  return `<path d="M ${x.toFixed(1)} ${TOP} h ${w.toFixed(1)} L ${x1 + w1} 900 H ${x1} Z"/>`;
};

/**
 * The sea, fitted to the box (x, y, w, h) and running on past its edges, so it fills whatever
 * the box is part of. Needs `SEA_DEF` in the document's defs.
 */
export const sea = (x, y, w, h) => `
    <g transform="translate(${x} ${y}) scale(${w / 1024} ${h / 1024})">
      <rect x="-512" y="-512" width="2048" height="2048" fill="url(#sea)"/>
      <g filter="url(#soft)" fill="url(#shaft)">${SHAFTS.map(shaft).join('')}</g>
    </g>`;
