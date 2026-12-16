/**
 * Hide the control panel when it is inside the room window — the desktop app in full screen,
 * or with "Control Panel in Room Window" — and bring it back from a small button in the
 * window's top-right corner.
 *
 * Not in the original, which had no full screen and kept the panel a window of its own
 * (`panelWindow.ts`), where closing it is the way to put it out of sight. Inside the room
 * window there is nothing to close, so this is the stand-in: one toggle, in one place, that
 * the player can find again. While hidden the room takes the panel's width, and the keyboard
 * still does everything the panel does. "Show Control Panel" in the menu brings it back too.
 * It stays hidden from room to room — a layout the player chose, not a window they closed.
 */
import { desktopHost } from '../platform/desktopHost.js';
import { wake } from './frameClock.js';
import { panelDetached } from './panelWindow.js';
import { subLang } from './playerSettings.js';
import { touchUi } from './touchButtons.js';
import { ui } from './screenState.js';
import '../styles/panelToggle.css';

let started = false;
let desktop = false;
let hidden = false;
let button: HTMLButtonElement | null = null;

function start(): void {
  if (started) return;
  started = true;
  const host = desktopHost();
  desktop = host !== null;
  host?.onPanelEvent((ev) => {
    if (ev.type === 'show') hidden = false;
    wake();
  });
}

/** Is the panel inside the room window in a mode where it can be hidden? */
function inPageDesktopPanel(): boolean {
  return desktop && !panelDetached() && !touchUi();
}

/** Has the player hidden the in-page panel? Read by `drawPanel` and the layout. */
export function panelCollapsed(): boolean {
  start();
  return hidden && inPageDesktopPanel();
}

/** Show the corner toggle when it applies. Every frame; a no-op off the desktop. */
export function syncPanelToggle(): void {
  start();
  if (!desktop) return;
  const want = inPageDesktopPanel() && ui.screen === 'room' && !ui.helpOpen;
  if (!button && !want) return;
  const b = (button ??= createButton());
  if (b.hidden === want) b.hidden = !want;
  if (!want) return;
  const cz = subLang() === 'cz';
  const label = hidden ? (cz ? 'Zobrazit ovládací panel' : 'Show control panel') : (cz ? 'Skrýt ovládací panel' : 'Hide control panel');
  if (b.getAttribute('aria-label') !== label) {
    b.setAttribute('aria-label', label);
    b.title = label;
    b.dataset.state = hidden ? 'hidden' : 'shown';
  }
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
  b.addEventListener('click', () => {
    hidden = !hidden;
    wake();
  });
  document.body.append(b);
  return b;
}
