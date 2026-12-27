/**
 * The intro and the ALTAR logo, natively: the browser's intro flow (`src/app/intro.ts`'s
 * IntroPlayer and `mapNav.ts`'s `playIntroMovies`), on the native movie player
 * (`movie.ts`), with the controller spec's start splash (A3 "Intro movies", B2).
 *
 * When it plays is the browser's: on a first run the logo then the intro, behind the start
 * splash, after which `ff.options`' `introSeen` is set and later sessions open on the map; and
 * the intro alone, straight away, from the map's top-left corner. Either way the game's sound
 * is killed first (KillSnd) — the movie carries its own — and the map comes back after it.
 *
 * Controls: on the splash any button starts (the owner's rule, 2026-12-28; the spec's was only
 * Ⓐ, which a TV remote does not have), but Back, a swipe and a stick (`NOT_START`); during a
 * movie any button skips it, logo → intro → map. A press in the first SKIP_GUARD_MS after the
 * splash does not skip, so mashing a button cannot lose the intro.
 *
 * What is drawn is the web's, sized in its CSS px at the window's density: the splash is the
 * title cover (`/cover.webp`, centred 38% down, min(88vw, 1100px) wide, on black) with the
 * start prompt under it, as plain text; a movie fills the window as `object-fit: contain` does
 * (the host's letterboxed present), and on a TV the explicit Skip button is replaced by a hint along the
 * bottom (A4: "Press any button to skip"; no legend during the intro). Native is AI-tier only,
 * so the movies are the AI encodes when they are there, as the web's `ai` tier picks them.
 */
import { t, uiLang } from './uiStrings.js';
import { ui } from '../../src/app/screenState.js';
import { saveSettings } from '../../src/core/settings.js';
import { audio } from './seams/audioEngine.js';
import { settings } from './seams/playerSettings.js';
import { NativeMovie } from './movie.js';
import { NativeSurface, decodeImage, type NativeImage } from './nativeSurface.js';
import { GlyphAtlas } from './subtitleDraw.js';
import type { NativeFace } from './subtitleFonts.js';
import { readBytes } from './shims.js';
import { fillText, loadUiFace, textWidth } from './uiDraw.js';

// ── Which file (src/app/introOverlay.ts) ─────────────────────────────────────────────

const LOGO_MOVIE = '/data/Movie/logo.mp4';
const INTRO_MOVIE = '/data/Movie/intro_clean.mp4';
const LOGO_MOVIE_AI = '/data/Movie/logo_ai.mp4';
const INTRO_MOVIE_AI = '/data/Movie/intro_ai.mp4';
/** The browser's HEAD probe, as a file check: a build without the AI movies falls back. */
const aiMovieAvailable = (u: string): boolean => __native.fileExists(u);
/** restates src/app/introOverlay.ts `export const logoMovie =` @ fda2b314e6d0 */
export const logoMovie = (): string => (aiMovieAvailable(LOGO_MOVIE_AI) ? LOGO_MOVIE_AI : LOGO_MOVIE);
/** restates src/app/introOverlay.ts `export const introMovie =` @ 832ca1a04187 */
export const introMovie = (): string => (aiMovieAvailable(INTRO_MOVIE_AI) ? INTRO_MOVIE_AI : INTRO_MOVIE);

// ── The player (src/app/intro.ts) ────────────────────────────────────────────────────

/**
 * IntroPlayer without the page: a queue of movies played in order, each URL resolved as it
 * starts; a load or decode error counts as the movie ending, so a missing file cannot wedge
 * the session; a skip on the gated splash does nothing. `confirmStart` is the controller's
 * way off the splash (the Xbox branch's, #165).
 * restates src/app/intro.ts `export class IntroPlayer {` @ 6b2e2a3e3cfc
 */
class NativeIntroPlayer {
  private queue: Array<() => string> = [];
  private onDone: (() => void) | null = null;
  private active = false;
  private splash = false;
  movie: NativeMovie | null = null;

  get playing(): boolean {
    return this.active;
  }

  get gated(): boolean {
    return this.splash;
  }

  start(resolvers: Array<() => string>, onDone: () => void, gated: boolean): void {
    this.queue = resolvers.slice();
    this.onDone = onDone;
    this.active = true;
    this.splash = gated;
    if (!gated) this.playCurrent();
  }

  confirmStart(): boolean {
    if (!this.active || !this.splash) return false;
    this.beginPlayback();
    return true;
  }

  private beginPlayback(): void {
    if (!this.splash) return;
    this.splash = false;
    this.playCurrent();
  }

  private playCurrent(): void {
    const resolve = this.queue[0];
    if (resolve === undefined) {
      this.finish();
      return;
    }
    this.movie?.close();
    this.movie = null;
    const url = resolve(); // resolved now, at play time
    try {
      this.movie = NativeMovie.open(url);
      this.movie.play(performance.now());
    } catch (e) {
      console.warn(`the movie ${url} did not play; going on without it`, e);
      this.movie?.close();
      this.movie = null;
      this.next();
    }
  }

  /** Once a frame: a movie that has run out is the browser's `ended`. */
  update(now: number): void {
    if (this.movie && this.movie.update(now)) this.next();
  }

  private next(): void {
    if (!this.active || this.splash) return;
    this.queue.shift();
    if (this.queue.length === 0) this.finish();
    else this.playCurrent();
  }

  skip(): void {
    if (!this.active || this.splash) return;
    this.next();
  }

  private finish(): void {
    this.active = false;
    this.movie?.close();
    this.movie = null;
    this.splash = false;
    const cb = this.onDone;
    this.onDone = null;
    cb?.();
  }
}

export const intro = new NativeIntroPlayer();

// ── The flow (src/app/mapNav.ts) ─────────────────────────────────────────────────────

let showMap: () => void = () => {};

/** What the intro returns to. Called once, by `game.ts`. */
export function initIntroScreen(h: { showMap: () => void }): void {
  showMap = h.showMap;
}

/** restates src/app/mapNav.ts `export function playIntroMovies(` @ 02da97992bd9 */
export function playIntroMovies(resolvers: Array<() => string>, gated: boolean, onFinish: () => void): void {
  if (intro.playing) return;
  ui.screen = 'intro';
  audio.killAll(); // KillSnd: the movie carries its own sound
  intro.start(resolvers, onFinish, gated);
}

/** restates src/app/mapNav.ts `export function playFirstRunIntro(` @ 89b348a13bf0 */
export function playFirstRunIntro(): void {
  playIntroMovies([logoMovie, introMovie], true, () => {
    settings.introSeen = true;
    saveSettings(settings);
    showMap();
  });
}

/** restates src/app/mapNav.ts `export function replayIntro(` @ 37594ef81fc6 */
export function replayIntro(): void {
  playIntroMovies([introMovie], false, () => showMap());
}

/**
 * Where a session opens (boot.ts): on a first run the intro, behind its splash; after that
 * the map. `force` plays the first-run intro anyway (`--intro`).
 */
export function openSession(force = false): void {
  if (settings.introSeen && !force) showMap();
  else playFirstRunIntro();
}

// ── Input ─────────────────────────────────────────────────────────────────────────────

/**
 * What does not start from the splash: Back; and what a hand picking up the controller moves
 * by accident, a swipe on the remote and the pad's sticks. The left stick and the d-pad arrive
 * as the same codes (native/host/main.c), so the d-pad does not start either.
 */
const NOT_START = /^(RemoteBack|RemoteSwipe.*|PadR?(Up|Down|Left|Right)|Escape|Tab)$/;
/** A press this soon after the splash belongs to the one that started: it skips nothing. */
const SKIP_GUARD_MS = 500;
let startedAt = -Infinity;
const MODIFIER = /^(Shift|Control|Alt|Meta)/;

/**
 * A key, or a pad's or remote's button, while the intro is up: it starts from the splash
 * (`NOT_START` aside), and skips a playing movie. A bare modifier does not skip, nor Tab (the
 * browser leaves it to focus navigation).
 * restates src/app/main.ts `if (intro.playing) {` @ dcc36c87f742
 */
export function introKeyDown(code: string): void {
  if (!intro.playing) return;
  if (MODIFIER.test(code)) return;
  if (intro.gated) {
    if (!NOT_START.test(code) && intro.confirmStart()) startedAt = performance.now();
    return;
  }
  if (code === 'Tab' || performance.now() - startedAt < SKIP_GUARD_MS) return;
  intro.skip();
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────

/** Where nothing is to be shown yet (before a movie's first frame): the layer's black. */
let black: NativeSurface | null = null;
let splashSurface: NativeSurface | null = null;
let hintSurface: NativeSurface | null = null;
let drawnFor = '';
let cover: NativeImage | null = null;
let faces: { label: NativeFace; hint: NativeFace } | null = null;
let facesLoad: Promise<void> | null = null;
const atlas = new GlyphAtlas();

/** The splash's art and type: the cover, and Mulish standing in for the web's system-ui. */
export function loadIntroArt(): Promise<void> {
  return (facesLoad ??= (async () => {
    cover = decodeImage((await readBytes('/cover.webp')).slice().buffer);
    faces = {
      label: await loadUiFace('/fonts/Mulish.ttf', 600),
      hint: await loadUiFace('/fonts/Mulish.ttf', 400),
    };
  })());
}

/** The window (or, headless, the default window's 1280×800), and its pixels per CSS px. */
function windowBox(): { w: number; h: number; dpr: number } {
  const ws = __native.windowSize();
  return ws ? { w: ws[0], h: ws[1], dpr: ws[2] } : { w: 1280, h: 800, dpr: 1 };
}

/** The splash's start prompt and the movies' skip hint, in the UI's language (`uiStrings.ts`). */
const startHint = (): string => t('pressToStart');
export const skipHint = (): string => t('skipHint');

/**
 * The splash: #intro-cover's title art over black, and the start prompt where the web has
 * #intro-start (bottom 20%, centred, 600 #cdd) — text alone, as nothing on a TV is clicked, and
 * 26px for the web's 18: without the button round it, it has to be read from across a room.
 */
export function paintSplash(s: NativeSurface, dpr: number): void {
  const W = s.width, H = s.height;
  s.setSmoothing(true);
  s.fillRect(0, 0, W, H, 0x000000);
  if (cover) {
    const cw = Math.min(0.88 * W, 1100 * dpr);
    const ch = (cw * cover.height) / cover.width;
    s.drawImage(cover, (W - cw) / 2, (H - ch) * 0.38, cw, ch);
  }
  if (!faces) return;
  s.setSmoothing(false);
  const px = 26 * dpr;
  const [asc, desc] = faces.label.metrics(px);
  const midY = 0.8 * H - 24 * dpr; // the middle of the web's 48px button
  fillText(s, atlas, faces.label, startHint(), (W - textWidth(faces.label, startHint(), px)) / 2, midY + (asc + desc) / 2, px, 0xccdddd);
}

/**
 * The skip hint (#intro-hint on a TV): 12px #cdd at half opacity, centred, 18px off the bottom
 * — on a TV too, not on the title-safe area's edge: like the button legend (`legend.ts`), a
 * hint hugs the screen's edge.
 */
export function paintHint(s: NativeSurface, dpr: number): void {
  s.clear();
  if (!faces) return;
  s.setSmoothing(false);
  const px = 12 * dpr;
  const w = textWidth(faces.hint, skipHint(), px);
  const [, desc] = faces.hint.metrics(px);
  s.setAlpha(0.5);
  fillText(s, atlas, faces.hint, skipHint(), (s.width - w) / 2, s.height - 18 * dpr + desc, px, 0xccdddd);
  s.setAlpha(1);
}

/**
 * One frame of the intro: advance the movie to its clock and say what to present — a texture,
 * and the overlay to put over it — or null when the intro has just finished.
 */
export function introFrame(now: number): { tex: number; overlay?: number } | null {
  if (!intro.playing) return null;
  intro.update(now);
  if (!intro.playing) return null;
  const { w, h, dpr } = windowBox();
  const key = `${w}x${h}@${dpr}|${faces ? 1 : 0}|${uiLang()}`;
  if (intro.gated) {
    if (!splashSurface || drawnFor !== key) {
      splashSurface = new NativeSurface(w, h);
      paintSplash(splashSurface, dpr);
      drawnFor = key;
    }
    return { tex: splashSurface.id };
  }
  if (!hintSurface || hintSurface.width !== w || hintSurface.height !== h || drawnFor !== key) {
    hintSurface = new NativeSurface(w, h);
    paintHint(hintSurface, dpr);
    drawnFor = key;
    splashSurface = null;
  }
  const tex = intro.movie?.tex ?? 0;
  if (tex) return { tex, overlay: hintSurface.id };
  black ??= new NativeSurface(1, 1);
  return { tex: black.id, overlay: hintSurface.id };
}
