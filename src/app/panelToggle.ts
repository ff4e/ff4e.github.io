/**
 * Hide the control panel when it is beside the room — in the browser, and in the desktop app
 * in full screen or with "Control Panel in Room Window" — and bring it back from a small
 * button at the top-right of the game.
 *
 * Not in the original, which kept the panel a window of its own; in the desktop app it still
 * is (`panelWindow.ts`), and closing that window is the way to put it out of sight. Beside the
 * room there is nothing to close, so this is the stand-in: one toggle, in one place, that the
 * player can find again. While hidden the room takes the panel's width, and the keyboard
 * still does everything the panel does. "Show Control Panel" in the desktop menu brings it
 * back too. It stays hidden from room to room — a layout the player chose, not a window they
 * closed.
 *
 * The change is animated by the LAYOUT, not by CSS: for its 260 ms the stage is laid out
 * part-way between the two (`mixLayouts`), once per frame, so a room that grows into the
 * freed width grows smoothly instead of jumping at the end, and the panel slides out of a
 * column narrowing at the same rate.
 */
import { desktopHost } from '../platform/desktopHost.js';
import type { StageLayout } from './layout.js';
import { panelCanvas, panelCol, stageRow } from './dom.js';
import { wake } from './frameClock.js';
import { panelDetached } from './panelWindow.js';
import { subLang } from './playerSettings.js';
import { touchUi } from './touchButtons.js';
import { ui } from './screenState.js';
import '../styles/panelToggle.css';

const SLIDE_MS = 260;

let started = false;
let hidden = false;
/** The animation: shown fraction `from` at `t0`, heading for `hidden ? 0 : 1`. */
let from = 1;
let t0 = 0;
/** This frame's shown fraction, fixed once per frame so every reader agrees. */
let shown = 1;
let button: HTMLButtonElement | null = null;

function start(): void {
  if (started) return;
  started = true;
  desktopHost()?.onPanelEvent((ev) => {
    if (ev.type === 'show') setHidden(false);
  });
}

function setHidden(want: boolean): void {
  if (want === hidden) return;
  from = shown;
  t0 = performance.now();
  hidden = want;
  wake();
}

/** Is the panel beside the room, where it can be hidden? (Not in touch play, not in its own window.) */
function besideRoom(): boolean {
  return !touchUi() && !panelDetached();
}

/** How much of the panel is shown: 1, 0, or part-way while it slides. 1 wherever it cannot be hidden. */
export function panelShown(): number {
  start();
  return besideRoom() ? shown : 1;
}

/** Has the player hidden the panel beside the room, all the way? */
export function panelCollapsed(): boolean {
  return panelShown() === 0;
}

/**
 * Advance the slide and show the toggle when it applies. Called every frame, BEFORE the
 * layout is synced, so the frame is laid out for the fraction it then draws.
 */
export function syncPanelToggle(now: number): void {
  start();
  const to = hidden ? 0 : 1;
  if (shown !== to) {
    const t = Math.min(1, (now - t0) / SLIDE_MS);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    shown = t >= 1 ? to : from + (to - from) * eased;
    wake();
  }
  // The frame loop would otherwise idle at the tick rate and the slide would step (framePacing.ts).
  ui.panelSliding = shown !== to;
  const want = besideRoom() && ui.screen === 'room' && !ui.helpOpen;
  if (!button && !want) return;
  const b = (button ??= createButton());
  if (b.hidden === want) b.hidden = !want;
  if (!want) return;
  // At the top-right of the game's row, below whatever the page has above it.
  const top = `${Math.round((stageRow?.getBoundingClientRect().top ?? 0) + 10)}px`;
  if (b.style.top !== top) b.style.top = top;
  const cz = subLang() === 'cz';
  const label = hidden ? (cz ? 'Zobrazit ovládací panel' : 'Show control panel') : (cz ? 'Skrýt ovládací panel' : 'Hide control panel');
  if (b.getAttribute('aria-label') !== label) {
    b.setAttribute('aria-label', label);
    b.title = label;
    b.dataset.state = hidden ? 'hidden' : 'shown';
  }
}

/**
 * The stage laid out `f` of the way from without the panel (`none`) to with it (`full`).
 * The panel keeps its full size and only its gap and the width it takes are mixed, so it
 * slides rather than shrinks.
 */
export function mixLayouts(none: StageLayout, full: StageLayout, f: number): StageLayout {
  const mix = (a: number, b: number): number => a + (b - a) * f;
  return {
    ...full,
    scale: mix(none.scale, full.scale),
    enlargeRef: mix(none.enlargeRef, full.enlargeRef),
    gap: full.gap * f,
    availW: mix(none.availW, full.availW),
    stageW: mix(none.stageW, full.stageW),
  };
}

/**
 * Narrow the panel's column to the shown fraction and slide the panel out of it, fading.
 * Called by `drawPanel` with the panel's full CSS width; clears itself once at rest.
 */
export function slidePanelColumn(f: number, panelW: number): void {
  const sliding = f < 1;
  const width = sliding ? `${(panelW * f).toFixed(2)}px` : '';
  if (panelCol.style.width !== width) panelCol.style.width = width;
  const overflow = sliding ? 'hidden' : '';
  if (panelCol.style.overflow !== overflow) panelCol.style.overflow = overflow;
  const transform = sliding ? `translateX(${(panelW * (1 - f)).toFixed(2)}px)` : '';
  if (panelCanvas.style.transform !== transform) panelCanvas.style.transform = transform;
  const opacity = sliding ? f.toFixed(3) : '';
  if (panelCanvas.style.opacity !== opacity) panelCanvas.style.opacity = opacity;
}

function createButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.id = 'panel-toggle';
  b.type = 'button';
  b.hidden = true;
  // Never takes the focus: Space swaps the fish, and on a focused button it would press it.
  b.tabIndex = -1;
  b.addEventListener('mousedown', (e) => e.preventDefault());
  // A panel-beside-the-picture glyph; the stylesheet fills the panel's side while it shows.
  b.innerHTML =
    '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="3" width="17" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
    '<rect class="side" x="12.5" y="3" width="6" height="14" rx="1" fill="currentColor"/><line x1="12.5" y1="3" x2="12.5" y2="17" stroke="currentColor" stroke-width="1.5"/></svg>';
  b.addEventListener('click', () => setHidden(!hidden));
  document.body.append(b);
  return b;
}
