/**
 * The menu smoke gate: the native menus and the remote's room mapping, driven the way a
 * player drives them — input events through `uiInput.ts`'s router, as the host delivers
 * them — over the real game flow, headless, against a store it wipes. Each step is checked
 * against the game's own state (the move record, the store's keys, the settings), never
 * against what the menu says about itself.
 *
 *   ff4e-native <bundle.js> --root public --headless --smoke-menus --store F
 *     [--smoke-out DIR] [--update-snapshot]
 *
 * It walks: the map's Options (☰, and the Options corner) — a volume step persisted to
 * `ff.options` and on the bus, the subtitle language persisted and the plaques following it,
 * no row for the subtitle font (whose `ff.subfont` the subtitles still read) — Help paging and closing, Back at the map's
 * root leaving the game, and no hints on the plain map; in a room, the remote's edge click
 * moving the active fish, its centre click switching fish, a swipe moving it one step, and
 * with the thumb kept on the surface (`--remote-keys`' Shift, `RemoteTouch`) holding the move
 * until it lifts — turning on a swipe the other way, letting go on another click, never
 * started by a resting thumb nor carried over from a swipe that closed the top bar, and an
 * edge click ending a swipe not counted twice — Play/Pause undoing (and repeating while held),
 * Back opening the top bar on World map WITHOUT pausing the room (it steps, its sound plays, no
 * remote input moves a fish, the hints step aside) and dropping a click hard on Back's heels,
 * Load greyed with no save, Save → the OK / Cancel prompt (focus, Cancel, Back) → saved, the
 * focus tick on a move and none on a non-move (the map, the bar, the prompt, Options), Load → confirm → the saved record restored, Options and Help pausing the room,
 * Restart, a declined prompt changing nothing, the web's gate refusing a save mid-move, the
 * pad's direct LB/RB/Ⓧ prompts and Ⓑ to the map, and the bar's World map. Back as an Apple TV
 * delivers it (press and release together, through GameController's handler): room → bar →
 * room five times over, and at the map's root left to the system.
 *
 * First, what the UI draws with (`uiAssetSmoke.ts`): every carved icon, timed at a 4K TV's
 * size, and every UI string's glyphs in both languages.
 *
 * The UI layout snapshot: at a dozen states the UI layer is drawn into a 1280×720 window
 * and what it drew — every rectangle, glyph, image and string, with its position — is
 * compared with native/ui-layout.snap.json. A layout change fails here with the first op
 * that moved; `--update-snapshot` rewrites the file (review its diff), and `--smoke-out`
 * keeps each state's pixels (`DIR/ui-<state>.rgba`, as compare.mjs reads them) and the
 * picture under it (`DIR/pic-<state>.rgba`: the room's composite or the map), to look at.
 */
import { count, engine, loadmode } from '../../src/app/gameState.js';
import { step } from '../../src/app/logicTick.js';
import { helpScreens, ui } from '../../src/app/screenState.js';
import { atRest } from '../../src/app/roomGates.js';
import { lengthOfRecord } from '../../src/core/record.js';
import { busMultiplier, loadSettings } from '../../src/core/settings.js';
import { voiceLanguage } from '../../src/audio/voiceLanguage.js';
import { voicesSwitched } from '../../src/app/voiceSwitch.js';
import { advance, currentRoom, draw, enterRoom, initGame, isPaused, roomReady, saveExists, showLegImage, showMap } from './game.js';
import { heldKeyState } from '../../src/app/movement.js';
import { ensureMapArt, mapFrame, mapPresented, mapSelectedCorner } from './mapScreen.js';
import {
  BAR_CLICK_GUARD_MS, BAR_ITEMS, CONFIRM_BUTTONS, OPTIONS_ROWS, barItemEnabled, menuOpen, openMenus, openOptions, topMenu, type BarItem,
} from './menus.js';
import { ensureOptionsArt } from './optionsPaint.js';
import { preloadHelpFigures } from './helpPaint.js';
import { TV_EDGE, confirmItems, legendItems, preloadLegendArt, type LegendScreen } from './legend.js';
import type { NativeAiScreen } from './nativeAiScreen.js';
import { loadSubtitleAssets, subtitleFace } from './roomSubtitles.js';
import { pinRandom } from './scene.js';
import { mixer } from './seams/audioEngine.js';
import { settings } from './seams/playerSettings.js';
import { LOGIC_MS } from './seams/stageGeometry.js';
import { soundTime } from './sound.js';
import { SUB_FACES } from './subtitleFonts.js';
import { inputFrame, lastInput, routeEvent, setExitHandler, setKeyboardIsRemote, setLastInput } from './uiInput.js';
import type { Insets } from './safeArea.js';
import { t } from './uiStrings.js';
import { initUiLayer, menusReady, paintUi, setBarSlide, type Box } from './uiLayer.js';
import { checkBarSlide } from './barSlideSmoke.js';
import { checkGrade } from './gradeSmoke.js';
import type { NativeSurface } from './nativeSurface.js';
import { currentCost, describeCost, resetCost } from './uiCost.js';
import { loadUiFonts, type UiOp } from './uiDraw.js';
import { checkIcons, checkStrings } from './uiAssetSmoke.js';
import { OVERLAY_HOLD_MS, inputOverlayOn } from './inputOverlay.js';
import { letterboxRect, roomCapH } from './roomFit.js';

class MenuSmokeFailure extends Error {}

const SNAPSHOT = 'native/ui-layout.snap.json';
const WIN_W = 1280, WIN_H = 720;

const settle = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

/** The host's clock for the router, advanced by hand so held-input timing is exact. */
let clock = 1_000_000;

async function press(code: string, down = true): Promise<void> {
  routeEvent(`${down ? '+' : '-'}${code}`, clock);
  await settle();
}

/**
 * A press and its release, as one quick tap. A tap that opens the top bar is followed by a
 * moment's wait, as a player's next click is: the bar drops a click sooner than
 * BAR_CLICK_GUARD_MS after it opens (`menus.ts`), which `checkBarGuard` presses into at once.
 */
async function tap(code: string): Promise<void> {
  const before = topMenu()?.kind;
  await press(code, true);
  await press(code, false);
  if (before !== 'bar' && topMenu()?.kind === 'bar') clock += BAR_CLICK_GUARD_MS;
}

/**
 * `presses` presses of the remote's Back as an Apple TV delivers them — each press and its
 * release together, between two of SDL's polls — through the host's path for them
 * (GameController's handler, `__native.remoteBackProbe`), routed as the loop routes the
 * host's events, then a frame. Returns what the host sent.
 */
async function tvBack(presses = 1): Promise<string[]> {
  const [, , codes] = __native.remoteBackProbe(presses);
  for (const ev of codes) routeEvent(ev, clock);
  await settle();
  inputFrame(clock);
  return codes;
}

/**
 * Run `fn` with the system owning Back where tvOS's would — at the map's root, as
 * `__native.systemBack` says on an Apple TV (it never does on a Mac) — handing `fn` what the
 * router told the host, frame by frame.
 */
async function asTv(fn: (owns: boolean[]) => Promise<void>): Promise<void> {
  const real = __native.systemBack;
  const owns: boolean[] = [];
  __native.systemBack = (atRoot: boolean): boolean => {
    owns.push(atRoot);
    return atRoot;
  };
  try {
    inputFrame(clock);
    await fn(owns);
  } finally {
    __native.systemBack = real;
    inputFrame(clock);
  }
}

/** One map frame, as the interactive loop takes it. */
async function mapTick(): Promise<void> {
  if (ui.screen !== 'room') {
    const shown = mapFrame(performance.now());
    if (shown) __native.presentTexture(shown.id);
    mapPresented();
  }
  await settle();
}

/** `n` game steps, bypassing the menu pause (to move a room on) — the clock moves with them. */
function steps(n: number): void {
  for (let i = 0; i < n; i++) {
    soundTime(LOGIC_MS);
    step();
    clock += LOGIC_MS;
    inputFrame(clock);
  }
}

/** Step until the fish are at rest and the undo point is banked. */
function rest(): void {
  for (let i = 0; i < 200 && !atRest(); i++) steps(1);
  steps(2);
}

async function untilReady(): Promise<void> {
  for (let i = 0; i < 10_000 && !roomReady(); i++) await new Promise((r) => setTimeout(r, 0));
  if (!roomReady()) throw new MenuSmokeFailure(`room ${currentRoom()} never became playable`);
  rest();
}

const moves = (): number => lengthOfRecord(engine?.srecord ?? '');

/**
 * Whether a recorded op lies inside a `w`×`h` area: its box (a text op's pen and the line of
 * its size above its baseline — its right end is not recorded, only that it starts inside).
 */
function opInside(op: UiOp, w: number, h: number): boolean {
  const n = (i: number): number => op[i] as number;
  const box = (x: number, y: number, bw: number, bh: number): boolean => x >= 0 && y >= 0 && x + bw <= w && y + bh <= h;
  switch (op[0]) {
    case 'rect': case 'frame': case 'strip': return box(n(1), n(2), n(3), n(4));
    case 'image': return box(n(2), n(3), n(4), n(5));
    case 'shape': case 'icon': return box(n(2), n(3), n(4), n(4));
    case 'text': return n(2) >= 0 && n(2) < w && n(3) - n(4) >= 0 && n(3) <= h;
    default: return false;
  }
}

/** Where a recorded op's position is held: [x, y]'s indices. */
const posAt = (op: UiOp): number => (op[0] === 'rect' || op[0] === 'frame' || op[0] === 'strip' ? 1 : 2);

/** `op` moved by (dx, dy). */
function shifted(op: UiOp, dx: number, dy: number): UiOp {
  const o = [...op];
  const i = posAt(op);
  o[i] = (o[i] as number) + dx;
  o[i + 1] = (o[i + 1] as number) + dy;
  return o;
}

/** An op's left and top (a text op's top is its baseline less its size). */
function opCorner(op: UiOp): [number, number] {
  const i = posAt(op), x = op[i] as number, y = op[i + 1] as number;
  return [x, op[0] === 'text' ? y - (op[4] as number) : y];
}

/**
 * The picture's box in a `ww`×`wh` window: the room's composite (capped by `capH`, as
 * `present` caps it), or the map, letterboxed.
 */
function pictureBox(cw: number, ch: number, ww: number, wh: number, capH = 0): Box {
  return letterboxRect(cw, ch, ww, wh, capH);
}

export async function runMenuSmoke(target: NativeAiScreen): Promise<number> {
  const args = __native.args();
  if (!args.includes('--store')) {
    console.error('--smoke-menus needs --store <file>: it wipes the store, so it must never be the player\'s');
    return 2;
  }
  const outDir = args.includes('--smoke-out') ? args[args.indexOf('--smoke-out') + 1] : undefined;
  const update = args.includes('--update-snapshot');
  localStorage.clear();
  pinRandom(1);
  let corners = 0;
  initGame({ verbose: false, demo: false, voices: 'cz', openCorner: () => { corners++; openOptions(); } });
  // The snapshot is the English UI whatever this machine's language (a first run follows it).
  settings.subtitles = 'en';
  settings.titDef = 'en';
  await loadSubtitleAssets();
  await initUiLayer();
  // Every state is drawn as it rests; the top bar's slide is checked on its own clock (below).
  setBarSlide(0);
  await ensureOptionsArt();
  await preloadHelpFigures('en');
  await preloadHelpFigures('cz');
  await preloadLegendArt();
  let exits = 0;
  setExitHandler(() => exits++);
  // Watch the mixer's bus gains: a volume step must reach the bus at once.
  let busSet: [string, number] | null = null;
  const setBusGain = mixer.setBusGain.bind(mixer);
  mixer.setBusGain = (bus, gain) => {
    busSet = [bus, gain];
    setBusGain(bus, gain);
  };

  let n = 0;
  const check = (ok: boolean, what: string): void => {
    n++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) throw new MenuSmokeFailure(what);
  };
  const snaps: Record<string, readonly UiOp[]> = {};
  /** Draw the UI layer at a state, into a `ww`×`wh` window (by default the snapshot's 1280×720). */
  const snap = (name: string, ww = WIN_W, wh = WIN_H, insets?: Insets): void => {
    // In a room, composite it first: the picture's box is the composite's size, as on screen.
    const inRoom = ui.screen === 'room' && draw(target, 0);
    const page = ui.screen === 'legimage' ? mapFrame(performance.now()) : null;
    const box = inRoom ? pictureBox(target.width, target.height, ww, wh, roomCapH(target.scale))
      : page ? pictureBox(page.width, page.height, ww, wh) : pictureBox(2560, 1920, ww, wh);
    const r = paintUi(ww, wh, box, insets);
    if (!r) throw new MenuSmokeFailure(`the UI layer drew nothing for ${name}`);
    snaps[name] = r.ops;
    if (!outDir) return;
    if (r.surface) __native.saveTexture(r.surface.id, `${outDir}/ui-${name}.rgba`);
    if (inRoom) __native.saveComposite(`${outDir}/pic-${name}.rgba`);
    else {
      const shown = mapFrame(performance.now());
      if (shown) __native.saveTexture(shown.id, `${outDir}/pic-${name}.rgba`);
    }
  };
  /** Is the room's legend in `source`'s glyphs on screen now (its "Switch fish" / "Little")? */
  const roomHints = (): boolean => {
    const r = paintUi(WIN_W, WIN_H, pictureBox(target.width, target.height, WIN_W, WIN_H, roomCapH(target.scale)));
    return !!r?.ops.some((op) => op[0] === 'text' && (op[1] === 'Switch fish' || op[1] === 'Little'));
  };
  /** Enter room `num` and return whether its first drawable frame shows the room's hints. */
  const enterShowsHints = async (num: number): Promise<boolean> => {
    await enterRoom(num);
    for (let i = 0; i < 10_000 && !draw(target, 0); i++) await new Promise((r) => setTimeout(r, 0));
    return roomHints();
  };
  /**
   * Draw the layer at 1920×1080 and 3840×2160 inside tvOS's title-safe insets (80 points at
   * the sides, 60 above and below): every op a menu records — in the safe area's coordinates —
   * must lie inside it, and the legend's must hug the SCREEN's edge instead: inside the
   * window, TV_EDGE (at 1080 lines) in from it, and on that line exactly (legend.ts). At 4K
   * (`k` 2) only after `firstMenusAt4k`, which needs nothing at that size drawn before it.
   */
  const insideSafeArea = (what: string, sizes: readonly number[] = [1, 2], hints = true): void => {
    for (const k of sizes) {
      const W = 1920 * k, H = 1080 * k, l = 80 * k, t = 60 * k, sw = W - 2 * l, sh = H - 2 * t, edge = TV_EDGE * k;
      const box = ui.screen === 'room' && draw(target, 0) ? pictureBox(target.width, target.height, W, H, roomCapH(target.scale)) : pictureBox(2560, 1920, W, H);
      const r = paintUi(W, H, box, [l, t, l, t]);
      const ops = r?.ops ?? [];
      const menu = ops.slice(0, r?.legendAt ?? 0), legend = ops.slice(r?.legendAt ?? 0);
      // Only a scrim may reach past it: one rectangle exactly the whole window.
      const scrim = (op: UiOp): boolean => op[0] === 'rect' && op[1] === -l && op[2] === -t && op[3] === W && op[4] === H;
      const out = menu.filter((op) => !opInside(op, sw, sh) && !scrim(op));
      check(out.length === 0,
        `${what} at ${W}×${H}: its menu stays inside tvOS's title-safe area (${out.length} of ${menu.length} drawn outside${out.length ? `, first ${JSON.stringify(out[0])}` : ''})`);
      // The legend in the window's coordinates, and in from its edge by `edge`.
      const moved = legend.map((op) => shifted(op, l - edge, t - edge));
      const off = moved.filter((op) => !opInside(op, W - 2 * edge, H - 2 * edge));
      const near = Math.min(...moved.map((op) => Math.min(...opCorner(op))));
      if (!hints) {
        check(legend.length === 0, `${what} at ${W}×${H}: no hints`);
        continue;
      }
      check(legend.length > 0 && off.length === 0 && Math.abs(near) <= 1,
        `${what} at ${W}×${H}: the legend hugs the screen's edge, ${edge} px in, not the title-safe area's (${off.length} of ${legend.length} past that${off.length ? `, first ${JSON.stringify(off[0])}` : ''}; its nearest ${near.toFixed(1)} px from the line)`);
    }
  };
  /** The top bar's focused tab. */
  const barSel = (): BarItem => BAR_ITEMS[(topMenu() as { sel: number }).sel]!;
  /** The confirm prompt's focused button. */
  const confirmSel = (): string => CONFIRM_BUTTONS[(topMenu() as { sel: number }).sel]!;
  /** Focus ticks the mixer has started (`focusSound.ts`, audio.c's cue). */
  const cues = (): number => __native.audioStatus().cues;
  /** The loudest sample of a capture. */
  const peak = (a: Float32Array): number => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  /** Focus the top bar's `item`, stepping toward it with `left` / `right` (the bar does not wrap). */
  const focusBar = async (item: BarItem, left = 'RemoteLeft', right = 'RemoteRight'): Promise<void> => {
    const want = BAR_ITEMS.indexOf(item);
    for (let i = 0; i < BAR_ITEMS.length && barSel() !== item; i++) {
      await tap(BAR_ITEMS.indexOf(barSel()) < want ? right : left);
    }
  };
  /**
   * The first top bar, confirm prompt, Options and Help at a 4K Apple TV's size (3840×2160,
   * tvOS's title-safe insets), as the room's frames would have them: nothing at that size is
   * cached yet, so the frames before a menu opens must get them ready — a little each (the
   * largest frame's rasterising is printed) — and each menu's first frame then costs about what
   * any later one does. On the Apple TV this interpreter is several times slower than on a Mac
   * (QuickJS on an A12 against an M-series core: ~3.5× by single-core benchmarks, taken as 5×
   * here), so a first frame is held under 50 ms there: 10 ms here. The first pause menu once
   * took ~0.6 s here, ~3 s and more on an A12, all of it rasterising its glass at that size
   * (then the pause menu, which the top bar replaced).
   */
  const firstMenusAt4k = async (): Promise<void> => {
    const W = 3840, H = 2160, insets = [160, 120, 160, 120] as const;
    const DEVICE_FACTOR = 5, DEVICE_MS = 50;
    const box = pictureBox(target.width, target.height, W, H, roomCapH(target.scale));
    let frames = 0, worst = 0;
    while (!menusReady() || frames === 0) {
      resetCost();
      const t = __native.now();
      paintUi(W, H, box, insets);
      worst = Math.max(worst, __native.now() - t);
      if (++frames > 600) break;
    }
    check(menusReady(), `at 2160 lines the menus get ready in ${frames} frames while none is up, the dearest frame ${worst.toFixed(1)} ms`);
    /** Open a menu with `code`'s press and release, timing that (the router and the menu's state), then its first frame. */
    const first = async (what: string, code: string): Promise<void> => {
      const t = __native.now();
      const was = topMenu()?.kind;
      routeEvent(`+${code}`, clock);
      routeEvent(`-${code}`, clock);
      const opening = __native.now() - t;
      if (was !== 'bar' && topMenu()?.kind === 'bar') clock += BAR_CLICK_GUARD_MS; // as `tap`
      await settle();
      resetCost();
      const t1 = __native.now();
      paintUi(W, H, box, insets);
      const ms = __native.now() - t1;
      check(ms * DEVICE_FACTOR < DEVICE_MS,
        `${what}'s first frame at 2160 lines: ${describeCost(currentCost(), ms)} (×${DEVICE_FACTOR} for an Apple TV: under ${DEVICE_MS} ms); the press that opened it ${opening.toFixed(1)} ms`);
    };
    await first('the top bar', 'RemoteBack');
    check(topMenu()?.kind === 'bar', 'that was the top bar');
    await focusBar('options');
    await first('Options', 'RemoteSelect');
    await tap('RemoteBack');
    await focusBar('help');
    await first('Help', 'RemoteSelect');
    await tap('RemoteBack');
    await focusBar('restart');
    await first('the restart prompt', 'RemoteSelect');
    check(topMenu()?.kind === 'confirm', 'that was the restart prompt');
    await tap('RemoteBack');
    await tap('RemoteBack');
    check(!menuOpen(), 'and Back closes them all');
  };
  /** Did state `name` draw the hints' dark strip (they lie over the picture)? */
  const strip = (name: string): boolean => snaps[name]!.some((op) => op[0] === 'strip');
  const stored = (): ReturnType<typeof loadSettings> => loadSettings();
  const t0 = __native.now();
  try {
    checkIcons(check);
    checkStrings(check, await loadUiFonts());
    await ensureMapArt();
    showMap();
    await mapTick();
    snap('map-key');
    check(snaps['map-key']!.length === 0, 'the keyboard on the map: no legend, and no UI layer drawn at all');
    routeEvent('!background', clock);
    await settle();
    check(ui.screen === 'map' && !menuOpen(), 'leaving the app on the map opens nothing');

    // ── The map's Options, from the pad's ☰ ────────────────────────────────────────
    await tap('PadMenu');
    check(topMenu()?.kind === 'options' && lastInput() === 'pad', 'the pad\'s ☰ on the map opens Options');
    snap('options-pad');
    insideSafeArea('Options, with the pad\'s legend,', [1]);
    const music0 = settings.volume.music;
    await tap('PadDown');
    await tap('PadDown');
    check(OPTIONS_ROWS[(topMenu() as { row: number }).row] === 'music', 'down moves to the music slider');
    await tap('PadRight');
    await tap('PadLeft');
    await tap('PadLeft');
    const want = Math.max(0, music0 - 1);
    check(settings.volume.music === want && stored().volume.music === want,
      `left/right step the music volume, persisted to ff.options (${music0} → ${stored().volume.music})`);
    check(busSet?.[0] === 'music' && busSet[1] === busMultiplier('music', want), 'and applied to the music bus at once');
    await tap('PadDown');
    const sub0 = settings.subtitles;
    await tap('PadRight');
    check(stored().subtitles !== sub0 && stored().subtitles === settings.subtitles,
      `right on Subtitles changes the language, persisted (${sub0} → ${stored().subtitles})`);
    while (settings.subtitles !== 'en') await tap('PadRight');
    check(stored().subtitles === 'en' && stored().titDef === 'en', 'English subtitles, and tit_def with them');
    await tap('PadDown');
    check(OPTIONS_ROWS[(topMenu() as { row: number }).row] === 'voices', 'below Subtitles are the Voices');
    const voices0 = settings.voices;
    await tap('PadRight');
    await voicesSwitched();
    check(stored().voices !== voices0 && stored().voices === settings.voices && voiceLanguage() === settings.voices,
      `right on Voices changes the voice language, persisted and applied (${voices0} → ${stored().voices})`);
    await tap('PadLeft');
    await voicesSwitched();
    check(stored().voices === voices0 && voiceLanguage() === voices0, 'and left changes it back');
    await tap('PadDown');
    check(OPTIONS_ROWS[(topMenu() as { row: number }).row] === 'help' && !(OPTIONS_ROWS as readonly string[]).includes('font'),
      'below Voices is Help: Options has no subtitle-font row');
    // The face is still the player's pick, read from the store as the browser stores it.
    localStorage.setItem('ff.subfont', SUB_FACES[1]!.name);
    await loadSubtitleAssets();
    const picked = subtitleFace()?.name;
    localStorage.removeItem('ff.subfont');
    await loadSubtitleAssets();
    check(picked === SUB_FACES[1]!.name && subtitleFace()?.name === SUB_FACES[0]!.name,
      `the subtitles still take their face from ff.subfont (${picked}), and the default without it (${subtitleFace()?.name})`);
    await tap('PadA');
    check(topMenu()?.kind === 'help' && helpScreens.page === 0 && openMenus().length === 2, 'Ⓐ on Help opens the help over Options, on page 1');
    snap('help-pad');
    await tap('PadRB');
    await tap('PadRB');
    await tap('PadLB');
    check(helpScreens.page === 1, `RB / LB turn the page (page ${helpScreens.page + 1})`);
    snap('help-page2');
    await tap('PadB');
    check(topMenu()?.kind === 'options', 'Ⓑ closes the help, back to Options');
    await tap('PadB');
    check(!menuOpen() && ui.screen === 'map', 'Ⓑ closes Options');

    // ── Back at the root, and the Options corner ──────────────────────────────────
    await tap('PadB');
    check(exits === 0 && ui.screen === 'map', 'the pad\'s Ⓑ on the plain map does nothing');
    snap('map-pad');
    check(snaps['map-pad']!.length === 0, 'the pad on the plain map: no hints (B6), and no UI layer drawn at all');
    await tap('Escape');
    check(exits === 1, 'the keyboard\'s Esc at the map\'s root leaves the game');
    await tap('RemoteBack');
    check(exits === 2, 'and so does the remote\'s Back (tvOS: Back at the top level goes Home)');
    await asTv(async (owns) => {
      const sent = await tvBack();
      check(sent.join() === '+RemoteBack,-RemoteBack' && owns[owns.length - 1] === true && exits === 2 && ui.screen === 'map' && !menuOpen(),
        `on an Apple TV, the remote's Back at the map's root is the system's (systemBack(true): Home), and the game does nothing with it (${sent.join()})`);
      // Two Backs drained in one poll (a stalled main thread queues them): the first closes
      // Options, the second lands at the root it uncovered before any frame — and is the
      // system's then, not the game's to quit on.
      await tap('RemotePlayPause');
      inputFrame(clock);
      const before = owns[owns.length - 1];
      const two = await tvBack(2);
      check(before === false && two.length === 4 && !menuOpen() && ui.screen === 'map' && exits === 2 && owns[owns.length - 1] === true,
        `on an Apple TV, Options (Play/Pause) then two Backs in one poll: Options closes, and the second Back is the system's at the root, decided at that press (${exits - 2} quits)`);
    });
    // And should the system ever not take Back at the root on tvOS (UI events somehow off),
    // the game still does nothing: it never quits itself there.
    const realTv = __native.tv, realBack = __native.systemBack;
    (__native as { tv: boolean }).tv = true;
    __native.systemBack = (): boolean => false;
    try {
      await tvBack();
    } finally {
      (__native as { tv: boolean }).tv = realTv;
      __native.systemBack = realBack;
      inputFrame(clock);
    }
    check(exits === 2 && ui.screen === 'map' && !menuOpen(), 'on tvOS, Back at the map\'s root never quits the game, even with the system not taking it');
    const keyCues = cues();
    for (let i = 0; i < 40 && mapSelectedCorner() !== 'options'; i++) {
      await tap(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'][Math.floor(i / 10)]!);
      await mapTick();
    }
    check(mapSelectedCorner() === 'options', 'the Options corner can be selected');
    check(cues() === keyCues, 'a Mac\'s keyboard moves the map\'s selection silently: the focus tick is for the TV\'s inputs');
    snap('map-corner');
    await tap('Space');
    check(corners === 1, 'Ⓐ on it runs its action');
    await settle();
    check(topMenu()?.kind === 'options', '...which opens Options');
    await tap('Escape');
    check(!menuOpen(), 'Esc closes it');

    // ── The hidden input overlay: Play/Pause held 5 s on the map ──────────────────
    const hold = async (): Promise<boolean> => {
      await press('RemotePlayPause');
      const opened = topMenu()?.kind === 'options';
      for (let ms = 0; ms <= OVERLAY_HOLD_MS; ms += 100) {
        clock += 100;
        inputFrame(clock);
      }
      await press('RemotePlayPause', false);
      return opened && !menuOpen() && ui.screen === 'map';
    };
    const off = paintUi(WIN_W, WIN_H, pictureBox(2560, 1920, WIN_W, WIN_H));
    check(!inputOverlayOn() && !off?.ops.some((op) => op[0] === 'text' && String(op[1]).includes('->')), 'the input overlay is off at start');
    const toggled = await hold();
    const log = __native.inputLog();
    const on = paintUi(WIN_W, WIN_H, pictureBox(2560, 1920, WIN_W, WIN_H));
    if (outDir && on?.surface) __native.saveTexture(on.surface.id, `${outDir}/ui-input-overlay.rgba`);
    check(toggled && inputOverlayOn() && log.some((l) => l.includes('route RemotePlayPause on map root -> menu options')) &&
      !!on?.surface && on.ops.some((op) => op[0] === 'text' && op[1] === log[log.length - 1]),
      `holding Play/Pause 5 s on the map shows the input log over the screen, and closes the Options its press opened (last line: ${log[log.length - 1]})`);
    check(await hold() && !inputOverlayOn(), 'and the same hold hides it');

    // ── A room, with the remote ───────────────────────────────────────────────────
    await tap('RemoteUp'); // on the map: the remote is the last input
    check(lastInput() === 'remote' && (paintUi(WIN_W, WIN_H, pictureBox(2560, 1920, WIN_W, WIN_H))?.ops.length ?? 1) === 0,
      'the remote on the plain map: no hints either (B6)');
    // The focus tick on the map: a click that moves the selection ticks once; one at the
    // map's edge, with nothing that way, leaves it and is silent.
    const mapAt = (): number | string | null => ui.mapHoverRoom ?? ui.mapHoverCorner;
    await mapTick(); // the frame mirrors the selection onto what the map draws
    let mq = cues(), stepped = '';
    for (const dir of ['RemoteDown', 'RemoteUp', 'RemoteRight', 'RemoteLeft']) {
      const from = mapAt();
      await tap(dir);
      await mapTick();
      if (mapAt() !== from) {
        stepped = `${from} → ${mapAt()}`;
        break;
      }
    }
    check(stepped !== '' && cues() === mq + 1, `on the map, a click that moves the selection (${stepped}) ticks once (${mq} → ${cues()})`);
    for (let i = 0; i < 40; i++) {
      const from = mapAt();
      await tap('RemoteLeft');
      await mapTick();
      if (mapAt() === from) break;
    }
    const edge = mapAt();
    mq = cues();
    await tap('RemoteLeft');
    await mapTick();
    check(mapAt() === edge && cues() === mq, `at the map's edge (${edge}) a click on past it leaves the selection, silently`);
    check(lastInput() === 'remote' && await enterShowsHints(1), 'entering a room, its first frame shows the remote\'s hints');
    await untilReady();
    await tap('RemoteSelect'); // a press makes the remote the last input
    await tap('RemoteSelect'); // and switches back
    const active0 = engine!.active;
    check(lastInput() === 'remote', 'the remote is the last input');
    await tap('RemoteSelect');
    check(engine!.active !== active0, `the remote's centre click switches the active fish (${active0} → ${engine!.active})`);
    await tap('RemoteSelect');
    let movedBy = '';
    for (const dir of ['RemoteRight', 'RemoteLeft', 'RemoteUp', 'RemoteDown']) {
      const before = moves();
      await press(dir);
      steps(8);
      await press(dir, false);
      rest();
      if (moves() > before) {
        movedBy = dir;
        break;
      }
    }
    check(movedBy !== '', `an edge click moves the active fish (${movedBy || 'no direction moved'})`);
    snap('room-remote');
    check(!strip('room-remote'), 'the remote\'s hints in the room\'s letterbox margin: no strip');
    snap('room-remote-fill', 800, 720);
    check(strip('room-remote-fill'), 'with the room filling the window, the hints lie over it on a dark strip');
    // Where the legend goes must not depend on which fish is active (the little fish's
    // picture is wider than the big one's): across window widths spanning the margin/top
    // switch, the same place with either fish.
    const placements = (): string[] => {
      const out: string[] = [];
      for (let ww = 760; ww <= 1400; ww += 8) {
        const r = paintUi(ww, WIN_H, pictureBox(target.width, target.height, ww, WIN_H, roomCapH(target.scale)));
        const move = r?.ops.find((op) => op[0] === 'text' && op[1] === 'Move');
        out.push(`${move?.[2]},${move?.[3]}`);
      }
      return out;
    };
    const fish0 = engine!.active, at0 = placements();
    await tap('RemoteSelect');
    const fish1 = engine!.active, at1 = placements();
    await tap('RemoteSelect');
    const rows = at0.filter((p) => Number(p.split(',')[1]) < 120).length;
    check(fish0 !== fish1 && at0.join() === at1.join() && rows > 0 && rows < at0.length,
      `switching fish never moves the legend: ${at0.length} window widths, ${rows} with the row on top, the same with either fish`);
    // The remote's touch surface as the host reads it, through SDL's own mapping of a Siri
    // Remote (y inverted): a lifted thumb must read as lifted, though SDL_GetGamepadAxis says
    // -1 for it, and a thumb as where it is, y pointing down.
    const [lifted, sdlY] = __native.remoteProbe(0, 0);
    const [thumb] = __native.remoteProbe(16384, 16384);
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-4;
    check(lifted === null && sdlY !== 0 && !!thumb && near(thumb[0], 0.5) && near(thumb[1], -0.5),
      `the remote's touch surface reads raw: a lifted thumb is none (SDL_GetGamepadAxis: ${sdlY}), raw (16384, 16384) is ${JSON.stringify(thumb?.map((v) => +v.toFixed(3)))}`);
    // ── Swipes move the fish (B6) ─────────────────────────────────────────────────
    const logged = (needle: string): boolean => __native.inputLog().slice(-30).some((l) => l.includes(needle));
    const start0 = moves();
    /** Undo back to `start0`: each check below starts from the same place. */
    const back0 = async (): Promise<void> => {
      for (let i = 0; i < 100 && moves() > start0; i++) {
        await tap('RemotePlayPause');
        rest();
      }
    };
    /** A quick click: down and up before a step, so it is one move (KeyRoom's tap, 1 → 3). */
    const click = async (code: string): Promise<void> => {
      await tap(code);
      rest();
    };
    // A way the active fish can go two steps from here, so a second move would show.
    let way = '';
    for (const dir of ['RemoteRight', 'RemoteLeft', 'RemoteUp', 'RemoteDown']) {
      await click(dir);
      clock += 400;
      await click(dir);
      clock += 400;
      const two = moves() === start0 + 2;
      await back0();
      if (two) {
        way = dir;
        break;
      }
    }
    check(way !== '' && moves() === start0, `the active fish can go two steps one way (${way || 'none'}), and undo brings it back`);
    const name = way.slice('Remote'.length).toLowerCase();
    const swipeTo = `RemoteSwipe${way.slice('Remote'.length)}`;
    const back = { RemoteRight: 'RemoteSwipeLeft', RemoteLeft: 'RemoteSwipeRight', RemoteUp: 'RemoteSwipeDown', RemoteDown: 'RemoteSwipeUp' }[way]!;
    let pre = moves();
    await tap(swipeTo);
    steps(10);
    rest();
    check(moves() === pre + 1, `a swipe moves the active fish one step, the thumb lifting at once (${pre} → ${moves()})`);
    await back0();
    // A click on the edge a swipe has just stepped to is that swipe's end (it finished on the
    // ring): one step, not two. A moment later, a click on that edge is a click again.
    pre = moves();
    await tap(swipeTo);
    inputFrame(clock);
    await click(way);
    check(moves() === pre + 1, `in a room, an edge click just after a swipe toward that edge is the swipe's end, not a second move (${pre} → ${moves()})`);
    clock += 400;
    await click(way);
    check(moves() === pre + 2, 'and a click on that edge a moment later moves it again');
    await back0();
    // A thumb resting on the surface moves nothing; only travel does.
    pre = moves();
    await press('RemoteTouch');
    steps(20);
    check(moves() === pre && heldKeyState() === 0, 'a thumb resting on the surface moves no fish');
    // The thumb kept on the surface after a swipe holds the move, at the held key's cadence.
    await tap(swipeTo);
    steps(20);
    check(heldKeyState() === 2 && moves() > pre && logged(`swipe holds ${name}`),
      `the thumb kept on the surface after a swipe keeps the move held (KeyRoom ${heldKeyState()}, ${pre} → ${moves()} moves)`);
    // An edge click toward the held direction is that swipe pressing on: it holds on.
    await press(way);
    await press(way, false);
    steps(4);
    check(heldKeyState() === 2, 'an edge click toward the held swipe\'s way: the hold goes on');
    // A swipe the other way turns it.
    await tap(back);
    steps(2);
    check(heldKeyState() === 2 && logged(`(was ${name})`), 'a swipe the other way, the thumb still down, turns the held move');
    await press('RemoteTouch', false);
    steps(2);
    rest();
    const stopped = moves();
    steps(20);
    check(heldKeyState() === 0 && moves() === stopped && logged('lets go of') && logged('lifted'), 'lifting the thumb lets go: the fish stops');
    // A centre click during a held swipe is that swipe's end (TestFlight tvOS builds 4-6: a
    // swipe must never switch fish): the hold goes on, and the fish stays.
    await press('RemoteTouch');
    await tap(swipeTo);
    steps(2);
    const fishA = engine!.active;
    await tap('RemoteSelect');
    steps(2);
    check(heldKeyState() === 2 && engine!.active === fishA && logged('RemoteSelect ends the swipe held'),
      'a centre click during a held swipe is its end: the hold goes on, and no fish switches');
    // Another click lets go of a held swipe and is itself: an edge click another way.
    const otherEdge = { RemoteRight: 'RemoteLeft', RemoteLeft: 'RemoteRight', RemoteUp: 'RemoteDown', RemoteDown: 'RemoteUp' }[way]!;
    await tap(otherEdge);
    steps(2);
    check(heldKeyState() === 0 && logged(`a click (${otherEdge})`), 'an edge click another way during a held swipe lets go of it');
    await press('RemoteTouch', false);
    rest();
    clock += 400;
    await tap('RemoteSelect');
    rest();
    check(engine!.active !== fishA, 'once the thumb has lifted, a centre click switches fish');
    await tap('RemoteSelect');
    rest();
    await back0();
    // The iPhone's Apple TV Remote (TestFlight tvOS builds 4-6: its swipes moved the fish the
    // wrong way or switched it). SDL maps it as a generic micro gamepad: d-pad buttons made of
    // where the thumb is, no touch axes. The host takes its touch from GameController, a d-pad
    // button only when the d-pad reads exactly that edge, and its tap as the centre.
    const tp = __native.remoteTouchpadProbe([
      [0.2, 0.8, ''], // a thumb high on the touchpad: x right, y down
      [0.2, 0.8, 'dpup'], // its Up is where the thumb is, not a press
      [-0.1, -0.7, 'dpdown'], // ...nor Down
      [0, 1, 'dpup'], // exactly the edge, as a digital d-pad: an edge click
      [0.3, 0.8, 'a'], // its tap, the thumb high: the centre
      [1, 0, 'a'], // a click with the d-pad exactly at an edge: that edge
      [0, 0, ''], // lifted
      [0, -0.6, '', 1], // one sample whose Up contradicts its y (read between GameController's two stores)...
      [0, -0.6, '', 1, 1], // ...read again, and again, as a click and a pause in the samples do: one sample still
      [0, -0.6, '', 1, 1],
      [0, -0.6, ''], // ...then consistent again: no flip, y down
      [0, -0.6, '', 1], // a controller whose y points down: its own Up says so, reading after reading
      [0, -0.6, '', 1],
      [0, -0.6, '', 1],
    ]);
    const [high, , , , tapHigh, edgeA, liftedTp, race, , reread, afterRace, , , flipped] = tp.steps;
    const codes = (i: number): string => tp.steps[i]!.codes.join(' ');
    check(tp.remote && tp.kind === 'touchpad' && !!high!.touch && near(high!.touch[0], 0.2) && near(high!.touch[1], -0.8),
      `the phone's remote is a remote of the touchpad kind (${tp.remote}, ${tp.kind}), its touch from GameController with y down (${JSON.stringify(high!.touch?.map((v) => +v.toFixed(3)))})`);
    check(codes(1) === '' && codes(2) === '' && codes(3) === '+RemoteUp -RemoteUp',
      `its d-pad buttons click only when the d-pad reads exactly that edge (${codes(1) || 'none'}; ${codes(2) || 'none'}; ${codes(3)})`);
    check(tapHigh!.codes.join(' ') === '+RemoteSelect -RemoteSelect' && edgeA!.codes.join(' ') === '+RemoteRight -RemoteRight',
      `its tap is the centre wherever the thumb is, exactly an edge is that edge (${tapHigh!.codes.join(' ')}; ${edgeA!.codes.join(' ')})`);
    check(liftedTp!.touch === null && !!flipped!.touch && near(flipped!.touch[1], -0.6),
      `lifted it reads none; a controller whose own Up is a negative y reads up (${JSON.stringify(flipped!.touch)})`);
    check(!!race!.touch && near(race!.touch[1], 0.6) && !!reread!.touch && near(reread!.touch[1], 0.6) && !!afterRace!.touch && near(afterRace!.touch[1], 0.6),
      `one sample whose direction buttons contradict its axis flips nothing, read three times (TestFlight tvOS build 9: a fast swipe turning back): ${JSON.stringify(race!.touch)}, ${JSON.stringify(reread!.touch)}, then ${JSON.stringify(afterRace!.touch)}`);
    check(race!.touch!.length === 3 && reread!.touch!.length === 3 && reread!.touch![2] === race!.touch![2] && afterRace!.touch![2]! > race!.touch![2]!,
      `the touchpad's reading carries its sample's time, the same when the sample is read again (${race!.touch![2]}, ${reread!.touch![2]}, ${afterRace!.touch![2]})`);
    // Off tvOS a pad with neither Y nor a right stick is a pad (SDL's Nintendo Switch Online
    // NES and Famicom pads): its d-pad moves the fish, never a touchpad's ignored presses.
    const nes = tp.nesPad;
    check(!!nes && !nes.remote && nes.codes.join(' ') === '+PadUp -PadUp',
      `on a Mac an NES-style pad (no Y, no right stick) is a pad, its Up an Up (${nes ? `${nes.remote}, ${nes.codes.join(' ') || 'none'}` : 'not run'})`);
    // Its swipes through the router, as the host hands them over (GameController's absolute
    // positions, y down) and its tap as the centre click it sends: a swipe that ends in a tap
    // moves the fish and never switches it; a tap that did not travel switches.
    const realTouch = __native.remoteTouch, realKind = __native.remoteKind;
    let thumbAt: [number, number] | null = null;
    __native.remoteTouch = () => thumbAt;
    __native.remoteKind = () => 'touchpad';
    try {
      const v = { RemoteRight: [1, 0], RemoteLeft: [-1, 0], RemoteUp: [0, -1], RemoteDown: [0, 1] }[way]!;
      const fishP = engine!.active;
      pre = moves();
      for (let i = 0; i <= 6; i++) {
        const f = -0.6 + (1.2 * i) / 6;
        thumbAt = [v[0]! * f + 0.05, v[1]! * f + 0.05];
        steps(1);
      }
      thumbAt = null;
      steps(1);
      await tap('RemoteSelect'); // the tap, just after the lift
      rest();
      check(moves() > pre && engine!.active === fishP && logged('after the thumb swiped'),
        `the phone: a swipe ending in its tap moves the active fish (${pre} → ${moves()}) and does not switch it`);
      await back0();
      // A fast swipe whose last samples run back toward the centre as the finger leaves the
      // glass (TestFlight tvOS build 9): the turn is held back, the lift drops it, and the
      // fish never walks back. A turn the thumb stays on still turns the held move.
      const backName = { right: 'left', left: 'right', up: 'down', down: 'up' }[name]!;
      clock += 400;
      pre = moves();
      for (const f of [-0.6, 0.1, 0.8, 0.5, 0.2]) {
        thumbAt = [v[0]! * f + 0.05, v[1]! * f + 0.05];
        steps(1);
      }
      thumbAt = null;
      steps(1);
      rest();
      check(moves() > pre && logged('reversal ignored: release decay') && !logged(`swipe holds ${backName}`),
        `the phone: a fast swipe's samples running back as it lifts turn nothing (${pre} → ${moves()} moves; ${logged('reversal ignored') ? 'ignored' : 'not ignored'})`);
      await back0();
      clock += 400;
      for (const f of [-0.6, 0.1, 0.8, 0.8, 0.8, 0.2, -0.3, -0.3, -0.3, -0.3]) {
        thumbAt = [v[0]! * f + 0.05, v[1]! * f + 0.05];
        steps(1);
      }
      check(logged('reversal confirmed') && logged(`(was ${name})`) || logged(`swipe ${backName} not taken`),
        'the phone: a swipe turned back with the thumb staying down turns the held move');
      thumbAt = null;
      steps(1);
      rest();
      await back0();
      clock += 400;
      thumbAt = [0.3, -0.5];
      steps(2);
      await tap('RemoteSelect');
      thumbAt = null;
      steps(1);
      rest();
      check(engine!.active !== fishP, 'the phone: a tap that did not travel switches fish');
      await tap('RemoteSelect');
      rest();
      // In a menu too its tap at a swipe's end is no click: the top bar stays, nothing opens.
      await tap('RemoteBack');
      const sel0 = barSel();
      for (let i = 0; i <= 6; i++) {
        thumbAt = [-0.6 + (1.2 * i) / 6, 0.1];
        steps(1);
      }
      thumbAt = null;
      steps(1);
      await tap('RemoteSelect');
      check(topMenu()?.kind === 'bar' && barSel() !== sel0, `the phone: in the top bar a swipe moves the focus (${sel0} → ${barSel()}) and its tap there opens nothing`);
      await tap('RemoteBack');
      rest();
      // A Siri Remote's thumb slides to where it clicks (the 1st generation: landing off-centre,
      // clicking in the centre): travel without a step is no swipe, and its centre click switches.
      __native.remoteKind = () => 'surface';
      clock += 400;
      const fishS = engine!.active;
      for (let i = 0; i <= 6; i++) {
        thumbAt = [0.4 - (0.3 * i) / 6, 0.3 - (0.3 * i) / 6 + 0.01];
        steps(1);
      }
      await tap('RemoteSelect');
      thumbAt = null;
      steps(1);
      rest();
      check(engine!.active !== fishS, 'a Siri Remote: a thumb sliding to the centre without a swipe, then a centre click, switches fish');
      clock += 400;
      await tap('RemoteSelect');
      rest();
    } finally {
      __native.remoteTouch = realTouch;
      __native.remoteKind = realKind;
    }
    clock += 400;
    // A swipe that closes the top bar does not carry on into the room: that thumb moves no
    // fish until it lifts.
    pre = moves();
    await press('RemoteTouch');
    await tap('RemoteBack');
    await tap('RemoteSwipeDown');
    check(!menuOpen(), 'a swipe down closes the top bar');
    await tap('RemoteSwipeDown');
    await tap(swipeTo);
    steps(10);
    check(moves() === pre && heldKeyState() === 0, 'and the same thumb swiping on moves no fish');
    await press('RemoteTouch', false);
    inputFrame(clock);
    clock += 400;
    await back0();
    const before = moves();
    check(before === start0, `undone back to before the swipes (${before} moves)`);
    await tap('RemotePlayPause');
    rest();
    check(moves() === before - 1, `Play/Pause undoes one move (${before} → ${moves()})`);
    // Three moves, then hold Play/Pause: the first undo at 350 ms, then one every 80 ms.
    for (let i = 0; i < 3; i++) {
      await press(movedBy);
      steps(8);
      await press(movedBy, false);
      rest();
    }
    const three = moves();
    await press('RemotePlayPause');
    for (let t = 0; t < 350 + 80 + 10; t += 10) {
      clock += 10;
      inputFrame(clock);
    }
    await press('RemotePlayPause', false);
    check(moves() === three - 2, `holding Play/Pause repeats the undo, and the release adds none (${three} → ${moves()})`);
    rest();
    // A hold whose release lands in a menu ends there: nothing repeats afterwards, and the
    // next press still works.
    for (let i = 0; i < 2; i++) {
      await press(movedBy);
      steps(8);
      await press(movedBy, false);
      rest();
    }
    const held = moves();
    await press('RemotePlayPause');
    await tap('RemoteBack');
    await press('RemotePlayPause', false);
    await tap('RemoteBack');
    for (let t = 0; t < 1000; t += 10) {
      clock += 10;
      inputFrame(clock);
    }
    check(!menuOpen() && moves() === held, `Play/Pause released inside the top bar undoes nothing, then or later (${held} → ${moves()})`);
    await tap('RemotePlayPause');
    rest();
    check(moves() === held - 1, 'and the next Play/Pause undoes one move');

    // ── A 4K Apple TV's first menus ─────────────────────────────────────────────
    await firstMenusAt4k();

    // ── The top bar (B6): Back in a room, and the room runs on under it ──────────
    check(!saveExists() && !barItemEnabled('load'), 'no save yet: Load is greyed');
    await tap('RemoteBack');
    check(topMenu()?.kind === 'bar' && !isPaused() && barSel() === 'map',
      'Back in a room opens the top bar, focused on World map, and does not pause the room');
    const c0 = count, sound0 = mixer.now();
    advance(LOGIC_MS * 1.5);
    advance(LOGIC_MS * 1.5);
    check(count > c0 && !mixer.paused && mixer.now() > sound0,
      `under the top bar the room steps on (${c0} → ${count}) and its sound plays (the mixer's clock ${sound0.toFixed(0)} → ${mixer.now().toFixed(0)} ms)`);
    // No remote input moves a fish while the bar has focus.
    const m0 = moves(), fish0b = engine!.active;
    await press('RemoteUp');
    steps(8);
    await press('RemoteUp', false);
    await tap('RemoteSwipeUp');
    await press('RemoteTouch');
    await tap('RemoteSwipeUp');
    steps(8);
    await press('RemoteTouch', false);
    await tap('RemotePlayPause');
    steps(8);
    check(topMenu()?.kind === 'bar' && moves() === m0 && engine!.active === fish0b && heldKeyState() === 0,
      'with the bar up, no click, swipe, held thumb or Play/Pause moves, switches or undoes a fish');
    check(!roomHints(), 'the room\'s hints step aside while the bar is up');
    snap('bar-remote');
    await tap('RemoteBack');
    check(!menuOpen() && roomHints(), 'Back hides it, and the room\'s hints are up at once');
    // World map is focused as the bar opens, and leaves the room without asking: a click hard
    // on Back's heels — a double press, a click already on its way — must not take it. The pad's
    // ☰ and Ⓐ just inside the guard, then the remote's Back and click at once.
    for (const [open, click, after, shut] of [
      ['PadMenu', 'PadA', BAR_CLICK_GUARD_MS - 10, 'PadB'], ['RemoteBack', 'RemoteSelect', 0, 'RemoteBack'],
    ] as const) {
      routeEvent(`+${open}`, clock);
      routeEvent(`-${open}`, clock);
      clock += after;
      routeEvent(`+${click}`, clock);
      routeEvent(`-${click}`, clock);
      await settle();
      check(ui.screen === 'room' && topMenu()?.kind === 'bar' && barSel() === 'map' && logged('after the top bar opened: dropped'),
        `${open} then ${click} ${after} ms later: the click is dropped (logged), the room stays, the bar up on World map`);
      clock += BAR_CLICK_GUARD_MS;
      await tap(shut);
      check(!menuOpen() && ui.screen === 'room', `and ${shut} closes it`);
    }
    // ── Back, as an Apple TV's remote delivers it (TestFlight build 2: it opened the pause
    // menu once in many presses). tvOS gives the app Menu/Back's press and release together;
    // SDL polls the button and loses such a press, so the host takes it from GameController's
    // handler instead (platform_tvos.m), every press a whole tap.
    const [fast, slow] = __native.remoteBackProbe(1);
    check(fast === 0 && slow === 2,
      `SDL's poll loses a Back pressed and released between two polls (${fast} events) and sees one held across a poll (${slow}): Back comes from GameController's handler`);
    await asTv(async (owns) => {
      let rounds = 0;
      for (let i = 0; i < 5; i++) {
        const open = await tvBack();
        const up = topMenu()?.kind === 'bar' && !isPaused() && owns[owns.length - 1] === false && open.length === 2;
        await tvBack();
        if (up && !menuOpen() && ui.screen === 'room' && !isPaused()) rounds++;
      }
      check(rounds === 5, `room → Back → top bar → Back → room, 5 times over, the game owning Back throughout, never paused (${rounds} of 5)`);
      const two = await tvBack(2);
      check(two.join() === '+RemoteBack,-RemoteBack,+RemoteBack,-RemoteBack' && !menuOpen() && ui.screen === 'room',
        'two presses between two polls are two taps: the top bar opens and closes again');
    });
    insideSafeArea('the room\'s remote legend');
    routeEvent('!background', clock);
    await settle();
    const c1 = count;
    advance(LOGIC_MS * 1.5);
    advance(LOGIC_MS * 1.5);
    check(topMenu()?.kind === 'bar' && !isPaused() && count > c1, 'coming back to the app in a room shows the top bar, the room running on');
    insideSafeArea('the top bar', [1, 2], false);
    // ...focused on Options, not World map: a click to resume a second later, past the guard,
    // must not leave the room (and its unsaved progress) unasked.
    check(barSel() === 'options', `coming back, the bar is focused on Options (${barSel()})`);
    clock += 1000;
    await tap('RemoteSelect');
    check(ui.screen === 'room' && topMenu()?.kind === 'options', 'a click a second later opens Options: the room stays');
    await tap('RemoteBack');
    check(topMenu()?.kind === 'bar', 'and Back closes it, back to the bar');
    await tap('RemoteBack');
    // Left and right move the focus, skipping the greyed Load, and stop at the ends (tvOS's
    // tab bars do not wrap); down, or Back, hides the bar.
    await tap('RemoteBack');
    const order: string[] = [];
    for (let i = 0; i < 4; i++) {
      await tap('RemoteSwipeRight');
      order.push(barSel());
    }
    for (let i = 0; i < 6; i++) {
      await tap('RemoteSwipeLeft');
      order.push(barSel());
    }
    check(order.join() === 'restart,save,options,help,options,save,restart,map,map,map',
      `a swipe moves the focus, skipping the greyed Load, stopping at the ends (${order.join(' → ')})`);
    // A swipe that finishes pressing the ring toward its edge is one step, not two; a click
    // on that edge a moment later is a click again.
    await focusBar('options', 'ArrowLeft', 'ArrowRight');
    await tap('RemoteSwipeLeft');
    const s1 = barSel();
    await tap('RemoteLeft');
    check(s1 === 'save' && barSel() === s1, 'a swipe that ends clicking the ring toward its edge steps the focus once');
    clock += 400;
    await tap('RemoteLeft');
    check(barSel() === 'restart', 'and a click on that edge a moment later steps it again');
    await tap('RemoteDown');
    check(!menuOpen(), 'a click down hides the bar');
    const select = async (item: BarItem): Promise<void> => {
      await focusBar(item);
      await tap('RemoteSelect');
    };
    const rec = engine!.srecord;
    await tap('RemoteBack');
    await select('save');
    check(topMenu()?.kind === 'confirm' && !isPaused(), 'Save asks first, and the prompt does not pause the room either');
    snap('confirm-save-remote');
    insideSafeArea('the confirm prompt', [1, 2], false);
    // A classic dialog: OK focused as it opens, left and right between OK and Cancel — a tick
    // for a move, none at either end — a click acting on the focused button.
    let q0 = cues();
    await tap('RemoteLeft');
    check(confirmSel() === 'ok' && cues() === q0, 'the prompt opens focused on OK; a click left there leaves it, silently');
    await tap('RemoteSwipeRight');
    check(confirmSel() === 'cancel' && cues() === q0 + 1, 'a swipe right focuses Cancel, with one focus tick');
    snap('confirm-save-remote-cancel');
    clock += 400;
    q0 = cues();
    await tap('RemoteRight');
    check(confirmSel() === 'cancel' && cues() === q0, 'a click right at Cancel leaves it, silently (no wrap)');
    await tap('RemoteSelect');
    check(topMenu()?.kind === 'bar' && !saveExists(), 'a click on Cancel declines: back on the top bar, nothing saved');
    await tap('RemoteSelect');
    check(topMenu()?.kind === 'confirm' && confirmSel() === 'ok', 'opened again, the prompt is focused on OK again');
    await tap('RemoteBack');
    check(topMenu()?.kind === 'bar' && !saveExists(), 'Back declines: back on the top bar, nothing saved');
    await tap('RemoteSelect');
    await tap('RemoteSelect');
    check(!menuOpen() && saveExists(), 'a click says yes: saved, and the bar is gone');
    check(JSON.parse(localStorage.getItem(`ff.save.${currentRoom()}`) ?? '{}').rec === rec, 'the slot holds the move record');
    // Move on, then load the save back.
    await press(movedBy);
    steps(8);
    await press(movedBy, false);
    rest();
    check(engine!.srecord !== rec, 'a move after the save');
    await tap('RemoteBack');
    await select('load');
    check(topMenu()?.kind === 'confirm', 'Load asks first');
    await tap('RemoteSelect');
    // A swipe while the load replays is not taken (the room moves nothing in a replay), so it
    // is no hold: afterwards, the same thumb's click toward that edge is a click.
    check(loadmode !== null, 'the load replays its record');
    await press('RemoteTouch');
    await tap(swipeTo);
    check(logged(`swipe ${name} not taken`), 'a swipe during the replay is not taken');
    for (let i = 0; i < 5000 && (loadmode || !atRest()); i++) steps(1);
    rest();
    check(engine!.srecord === rec, 'yes: the saved record is restored');
    clock += 400;
    await press(way);
    check(heldKeyState() === 1, `after the replay, the same thumb's click toward the swiped edge is a click (KeyRoom ${heldKeyState()})`);
    await press(way, false);
    await press('RemoteTouch', false);
    rest();
    // A held swipe the room lets go of on its own (an undo rebuilds it) is no hold any more.
    await press('RemoteTouch');
    await tap(swipeTo);
    steps(40); // on to the wall, where the fish rests and an undo can act
    const run = moves();
    await tap('RemotePlayPause');
    steps(1);
    clock += 400;
    await press(way);
    check(moves() < run && heldKeyState() === 1 && logged('the room let go of it first'),
      `a held swipe an undo dropped is forgotten: a click toward its edge is a click (${run} → ${moves()} moves, KeyRoom ${heldKeyState()})`);
    await press(way, false);
    await press('RemoteTouch', false);
    rest();
    await tap('RemoteBack');
    for (let i = 0; i < 3000 && !atRest(); i++) steps(1); // the bar does not pause: let the room settle
    await select('load');
    await tap('RemoteSelect');
    for (let i = 0; i < 5000 && (loadmode || !atRest()); i++) steps(1);
    rest();
    check(engine!.srecord === rec, 'loaded back');

    // Options and Help from the top bar pause the room — whole panels over it — and close
    // back to the bar, which does not.
    await tap('RemoteBack');
    await select('options');
    check(topMenu()?.kind === 'options' && isPaused() && mixer.paused, 'Options from the top bar pauses the room and holds its sound');
    // Its rows tick — heard while the room's sound holds, the mixer's clock staying put — and
    // quick ticks restart the one sound rather than pile up: two at once peak as one does.
    const oq = cues(), oclock = mixer.now();
    await tap('RemoteDown');
    const one = peak(mixer.advance(60, true)!);
    await tap('RemoteDown');
    await tap('RemoteDown');
    const two = peak(mixer.advance(60, true)!);
    check(cues() === oq + 3 && one > 0.05 && one < 0.5 && Math.abs(two - one) < 1e-6 && mixer.now() === oclock,
      `Options over the paused room: each row ticks (peak ${one.toFixed(3)}), two quick ticks sound as one (${two.toFixed(3)}), the room's clock held`);
    for (let i = 0; i < 3; i++) await tap('RemoteUp');
    const fx0 = settings.volume.effect;
    await tap('RemoteRight');
    check(stored().volume.effect === Math.min(12, fx0 + 1), 'an edge click right raises the effect volume, persisted');
    await tap('RemoteLeft');
    snap('options-remote');
    await tap('RemoteBack');
    check(topMenu()?.kind === 'bar' && !isPaused() && !mixer.paused, 'Back closes Options, back to the top bar, the room running again');
    await select('help');
    check(topMenu()?.kind === 'help' && isPaused(), 'Help from the top bar pauses the room');
    await tap('RemoteRight');
    check(topMenu()?.kind === 'help' && helpScreens.page === 1, 'Help pages right');
    await tap('RemoteSelect');
    check(topMenu()?.kind === 'bar' && !isPaused(), 'a click closes the help, back to the bar');
    await select('restart');
    await tap('RemoteSelect');
    rest();
    check(!menuOpen() && moves() === 0, 'Restart → yes: the room starts over');

    // The web's gate still decides: F2 refuses while a fish is moving.
    localStorage.removeItem(`ff.save.${currentRoom()}`);
    await press(movedBy);
    steps(1);
    check(!atRest(), 'a fish is mid-move');
    await press(movedBy, false);
    await tap('RemoteBack');
    await focusBar('save');
    await tap('RemoteSelect');
    check(topMenu()?.kind === 'confirm' && !atRest(), 'Save asks, the fish still mid-move');
    await tap('RemoteSelect');
    check(!saveExists(), 'Save → yes mid-move is refused, as F2 is on the web');
    rest();

    // ── The pad's direct shortcuts, and the keyboard ──────────────────────────────
    await tap('PadX');
    check(topMenu()?.kind === 'confirm' && lastInput() === 'pad', 'the pad\'s Ⓧ asks to restart');
    snap('confirm-restart-pad');
    await tap('PadB');
    check(!menuOpen(), 'Ⓑ says no');
    await tap('PadRB');
    check(!menuOpen(), 'RB with no save opens nothing');
    await tap('PadLB');
    check(topMenu()?.kind === 'confirm', 'LB asks to save');
    await tap('PadA');
    check(saveExists(), 'Ⓐ says yes: saved');
    snap('room-pad');
    await tap('PadMenu');
    check(topMenu()?.kind === 'bar' && !isPaused(), 'the pad\'s ☰ opens the top bar');
    snap('bar-pad');
    await tap('PadMenu');
    check(!menuOpen(), 'and closes it');
    await tap('PadMenu');
    await tap('PadB');
    check(!menuOpen() && ui.screen === 'room', 'Ⓑ closes it too, staying in the room');
    await tap('Escape');
    check(topMenu()?.kind === 'bar' && lastInput() === 'key', 'the keyboard\'s Esc opens the top bar');
    snap('bar-key');
    const screens: LegendScreen[] = ['room', 'options', 'help'];
    check(screens.every((sc) => legendItems(sc, 'key').length === 0) && confirmItems('key').length === 0,
      'the keyboard gets no button hints on any screen, nor on the confirm prompt');
    check(screens.every((sc) => legendItems(sc, 'pad').length > 0 && legendItems(sc, 'remote').length > 0),
      'the pad and the remote get them on every screen');
    // The keyboard's confirm prompt: the question alone, answered by Esc and Enter.
    localStorage.removeItem(`ff.save.${currentRoom()}`);
    await focusBar('save', 'ArrowLeft', 'ArrowRight');
    await tap('Enter');
    check(topMenu()?.kind === 'confirm' && lastInput() === 'key', 'Enter on Save asks first');
    snap('confirm-save-key');
    await tap('Escape');
    check(topMenu()?.kind === 'bar' && !saveExists(), 'Esc declines: back on the top bar, nothing saved');
    await tap('Enter');
    await tap('Enter');
    check(!menuOpen() && saveExists(), 'Enter says yes: saved, and the bar is gone');
    await tap('Escape');
    check(topMenu()?.kind === 'bar', 'Esc opens the top bar again');
    await tap('Escape');
    check(!menuOpen(), 'and Esc hides it');
    snap('room-key');
    check(snaps['room-key']!.length === 0, 'the keyboard in a room: no legend, and no UI layer drawn at all');
    await tap('PadB');
    check(ui.screen === 'map', 'the pad\'s Ⓑ goes straight to the map');
    await enterRoom(1);
    await untilReady();
    // A prompt the pad opened on its own (no bar under it, and it does not pause) is dropped
    // when the room goes from under it — as a win's countdown ends — not left over the map.
    await tap('PadX');
    check(topMenu()?.kind === 'confirm', 'Ⓧ asks to restart');
    showMap();
    inputFrame(clock);
    check(ui.screen === 'map' && !menuOpen(), 'the room leaving under the pad\'s prompt closes it: nothing is left over the map');
    await enterRoom(1);
    await untilReady();
    // The colour grade the room is presented with.
    checkGrade({ check, drawRoom: () => draw(target, 0), compositeSize: () => [target.width, target.height], outDir });
    // The top bar's slide, ending with its World map leaving the room.
    await checkBarSlide({
      check,
      tap,
      paint: () => {
        const inRoom = ui.screen === 'room' && draw(target, 0);
        return paintUi(WIN_W, WIN_H, inRoom ? pictureBox(target.width, target.height, WIN_W, WIN_H, roomCapH(target.scale)) : pictureBox(2560, 1920, WIN_W, WIN_H));
      },
      moveFish: async () => {
        for (const dir of ['RemoteRight', 'RemoteLeft', 'RemoteUp', 'RemoteDown']) {
          const before = moves();
          await press(dir);
          steps(8);
          await press(dir, false);
          rest();
          if (moves() > before) return true;
        }
        return false;
      },
      pressWorldMap: () => select('map'),
      save: (name, surface) => {
        if (!outDir || !surface) return;
        __native.saveTexture((surface as NativeSurface).id, `${outDir}/ui-${name}.rgba`);
        if (ui.screen === 'room') __native.saveComposite(`${outDir}/pic-${name}.rgba`);
      },
    });
    check(ui.screen === 'map' && !menuOpen(), 'the top bar\'s World map leaves the room');

    // A story page: no hints (B6: none on the map's side), and any button dismisses it.
    check(lastInput() === 'remote', 'the remote is still the last input');
    await showLegImage(1);
    check(ui.screen === 'legimage', 'a story page is up');
    snap('legimage-remote-fill', 960, 720);
    check(snaps['legimage-remote-fill']!.length === 0, 'with the remote, a story page has no hints, and no UI layer is drawn');
    setLastInput('pad');
    check(paintUi(960, 720, pictureBox(2560, 1920, 960, 720))?.ops.length === 0, 'nor with the pad');
    setLastInput('remote');
    await tap('RemoteSelect');
    check(ui.screen === 'map', 'a click dismisses it');

    // `--remote-keys`: the keyboard is the remote, every key of it. A key the host leaves
    // unmapped (Space reaching the game as itself, a letter) keeps the remote's hints up.
    setKeyboardIsRemote(true);
    check(await enterShowsHints(2), 'back from the map into KUFRIK: its first frame shows the remote\'s hints');
    await untilReady();
    await tap('Space');
    await tap('KeyQ');
    check(lastInput() === 'remote' && roomHints(), 'with --remote-keys, Space and a letter keep the remote\'s hints');
    setKeyboardIsRemote(false);
    await tap('Space');
    check(lastInput() === 'key' && !roomHints(), 'without it, Space is the keyboard: no hints');

    // ── Czech: the UI follows the subtitles' language ────────────────────────────
    settings.subtitles = 'cz';
    settings.titDef = 'cz';
    await tap('PadMenu');
    snap('bar-pad-cz');
    check(['Mapa', 'Uložit', 'Nápověda'].every((w) => snaps['bar-pad-cz']!.some((op) => op[0] === 'text' && op[1] === w)),
      'with Czech subtitles the top bar is Czech');
    await tap('PadB');
    snap('room-pad-cz');
    check(snaps['room-pad-cz']!.some((op) => op[0] === 'text' && op[1] === 'Malá'), 'and so is the room\'s legend');
    await tap('PadX');
    snap('confirm-restart-pad-cz');
    await tap('PadB');
    openOptions();
    snap('options-pad-cz');
    await tap('PadB');
    settings.subtitles = 'off';
    check(t('help') === 'Nápověda', 'subtitles off: the UI keeps the last language chosen');
    settings.subtitles = 'en';
    settings.titDef = 'en';
    check(t('help') === 'Help', 'and English with English subtitles');

    // ── A TV's legend, at the screen's edge, and its top bar ──────────────────────
    // Room 1 (the list down the left margin) and UTES, wider than the screen (a row along
    // the top), at a 1080-line and a 2160-line Apple TV with the remote; the map, which has
    // none; and room 1's top bar, in English and Czech.
    setLastInput('remote');
    const tv = async (name: string): Promise<void> => {
      snap(`tv-${name}-1080`, 1920, 1080, [80, 60, 80, 60]);
      snap(`tv-${name}-2160`, 3840, 2160, [160, 120, 160, 120]);
    };
    showMap();
    await mapTick();
    await tv('map');
    check(snaps['tv-map-1080']!.length === 0 && snaps['tv-map-2160']!.length === 0, 'a TV\'s map: no hints (B6)');
    await enterRoom(1);
    await untilReady();
    await tv('room');
    for (const lang of ['en', 'cz'] as const) {
      settings.subtitles = lang;
      settings.titDef = lang;
      await tap('RemoteBack');
      await tv(`bar-${lang}`);
      await focusBar('restart');
      await tap('RemoteSelect');
      await tv(`confirm-${lang}`);
      await tap('RemoteBack');
      await tap('RemoteBack');
    }
    settings.subtitles = 'en';
    settings.titDef = 'en';
    for (const lines of [1080, 2160]) {
      const bar = (lang: string): readonly UiOp[] => snaps[`tv-bar-${lang}-${lines}`]!;
      check(['en', 'cz'].every((lang) => bar(lang).length > 0 && bar(lang).every((op) => opInside(op, 1760 * lines / 1080, 960 * lines / 1080)) &&
        Math.min(...bar(lang).map((op) => opCorner(op)[1])) === 0) && bar('en').some((op) => op[1] === 'World map') && bar('cz').some((op) => op[1] === 'Mapa'),
      `at ${lines} lines the top bar keeps to the title-safe area, along its top, in English and Czech`);
      const dialog = (lang: string): readonly UiOp[] => snaps[`tv-confirm-${lang}-${lines}`]!;
      check([['en', 'OK', 'Cancel'], ['cz', 'OK', 'Zrušit']].every(([lang, ok, cancel]) =>
        dialog(lang!).some((op) => op[1] === ok) && dialog(lang!).some((op) => op[1] === cancel)),
      `at ${lines} lines the restart prompt has its OK and Cancel, in English and Czech`);
    }
    await enterRoom(7);
    await untilReady();
    await tv('wide');
    // Against the SCREEN's edge, not the title-safe area's (TestFlight feedback: too far in),
    // TV_EDGE in (20 px at 1080 lines, ×u): the list's chips at its left, the row's at its top —
    // and nothing outside the window. The ops are in the safe area's coordinates: (l, t) off.
    for (const lines of [1080, 2160]) {
      const k = lines / 1080, l = 80 * k, t = 60 * k, W = 1920 * k, H = lines, edge = TV_EDGE * k;
      const chips = (name: string): UiOp[] => snaps[`tv-${name}-${lines}`]!.filter((op) => op[0] === 'rect');
      const left = (name: string): number => l + Math.min(...chips(name).map((op) => op[1] as number));
      const top = (name: string): number => t + Math.min(...chips(name).map((op) => op[2] as number));
      check(left('room') === edge && top('wide') === edge &&
        ['room', 'wide'].every((nm) => snaps[`tv-${nm}-${lines}`]!.every((op) => opInside(shifted(op, l, t), W, H))),
      `at ${lines} lines the TV legend hugs the screen's edge, ${edge} px in: room 1's list at its left (${left('room')}), UTES's row at its top (${top('wide')})`);
    }

    // ── The layout snapshot ──────────────────────────────────────────────────────
    const json = `${JSON.stringify(snaps, null, 0).replace(/\],\[/g, '],\n[').replace(/":\[\[/g, '":[\n[')}\n`;
    if (update) {
      __native.writeText(SNAPSHOT, json);
      console.log(`  wrote ${SNAPSHOT} (${Object.keys(snaps).length} states)`);
    } else {
      const committed = __native.readText(SNAPSHOT);
      if (committed === null) throw new MenuSmokeFailure(`${SNAPSHOT} is missing: run with --update-snapshot and commit it`);
      const old = JSON.parse(committed) as Record<string, UiOp[]>;
      for (const name of new Set([...Object.keys(old), ...Object.keys(snaps)])) {
        const a = old[name] ?? [], b = snaps[name] ?? [];
        const at = a.findIndex((op, i) => JSON.stringify(op) !== JSON.stringify(b[i]));
        const diff = at >= 0 ? at : a.length !== b.length ? Math.min(a.length, b.length) : -1;
        if (diff >= 0) {
          __native.writeText('native/build/ui-layout.snap.new.json', json);
          throw new MenuSmokeFailure(`UI layout of "${name}" changed at op ${diff}: ${JSON.stringify(a[diff])} → ${JSON.stringify(b[diff])} ` +
            '(the new snapshot is native/build/ui-layout.snap.new.json; if intended, rerun with --update-snapshot)');
        }
      }
      check(true, `the UI layout matches ${SNAPSHOT} (${Object.keys(snaps).length} states)`);
    }
  } catch (e) {
    console.log(`menu smoke FAILED: ${e instanceof MenuSmokeFailure ? e.message : e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e)}`);
    return 1;
  }
  console.log(`menu smoke: ${n} checks passed in ${((__native.now() - t0) / 1000).toFixed(1)} s`);
  return 0;
}
