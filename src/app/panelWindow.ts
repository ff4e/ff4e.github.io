/**
 * The control panel as a window of its own — the desktop app's two-window game.
 *
 * ── What the original did ─────────────────────────────────────────────────────
 * The 1998 game was two windows: the room, centred on the screen, and the panel (`TOvl`,
 * caption "Ovládání", 155x395), placed at the screen's top-right corner (UMain.pas:255-257).
 * A fresh panel was created for every room. Closing it did not close it:
 * `TOvl.FormCloseQuery` refused, minimised the panel and gave the focus back to the room
 * (Uovl.pas:1035-1043). Keys typed into either window drove the game (`TOvl.FormKeyDown`,
 * Uovl.pas:990).
 *
 * ── What this does ────────────────────────────────────────────────────────────
 * In the desktop shell (`desktop/`, `src/platform/desktopHost.ts`) the panel column is
 * MOVED into a second window while a room is on screen, and back into the page on every
 * other screen, where the map's floating Options needs it. That second window is opened
 * with `window.open`, so it shares this page's JavaScript: the canvas keeps its context
 * and its listeners, `drawPanel` paints it where it is, and there is no second copy of the
 * game or of its state. Keys and the pointer's release in the panel window are handed to
 * this window, where the keyboard router and the panel's release handler live.
 *
 * Closing the panel window HIDES it (the shell refuses the close, as the original did). It
 * comes back from the menu ("Show Control Panel"), or with the next room, as the original's
 * fresh panel did. "Control Panel in Room Window" puts it back beside the room, where the
 * web game has it, and so does full screen, where a second window would be out of sight.
 */
import { PANEL_H, PANEL_W } from '../render/hud.js';
import { desktopHost, type DesktopHost } from '../platform/desktopHost.js';
import { panelCol } from './dom.js';
import { wake } from './frameClock.js';
import { subLang } from './playerSettings.js';
import { touchUi } from './touchButtons.js';
import { ui } from './screenState.js';

let host: DesktopHost | null = null;
let docked = false;
let fullscreen = false;
/** The player closed the panel window, and nothing has brought it back yet. */
let closedByPlayer = false;
let panelWin: Window | null = null;
/** What the shell was last asked for. */
let shown = false;
let lastScreen: typeof ui.screen | null = null;
/** Where the column lives in this page, to put it back exactly there. */
let home: { parent: Node; next: Node | null } | null = null;

let started = false;

/**
 * Meet the shell, the first time anything asks. Lazy rather than an `init*()` for
 * `main.ts` to call: everything here is read from the frame loop or the layout, and
 * module scope stays inert either way. A no-op outside the desktop app.
 */
function start(): void {
  if (started) return;
  started = true;
  host = desktopHost();
  if (!host) return;
  docked = host.panelDocked;
  host.onPanelEvent((ev) => {
    if (ev.type === 'closed') closedByPlayer = true;
    else if (ev.type === 'show') closedByPlayer = false;
    else if (ev.type === 'docked') docked = ev.value;
    else fullscreen = ev.value;
    wake();
  });
}

/**
 * Is the panel a window of its own in this mode — the desktop app, undocked, not full
 * screen, played with the mouse? Not tied to the screen: the room window is then sized
 * without the panel on the map too, so objects keep one size across screens.
 */
export function panelDetached(): boolean {
  start();
  return host !== null && !docked && !fullscreen && !touchUi();
}

/** Is the column in the panel window right now? */
export function panelInWindow(): boolean {
  return panelWin !== null && panelCol.ownerDocument === panelWin.document;
}

/** The panel's CSS size in its own window: as large as the window, at the panel's shape. */
export function panelWindowCss(): { w: number; h: number } | null {
  if (!panelWin || !panelInWindow()) return null;
  const s = Math.max(0, Math.min(panelWin.innerWidth / PANEL_W, panelWin.innerHeight / PANEL_H));
  return { w: PANEL_W * s, h: PANEL_H * s };
}

/**
 * Put the column where it belongs this frame and tell the shell whether to show the
 * window. Called every frame before `drawPanel`; two comparisons outside the desktop app.
 */
export function syncPanelWindow(): void {
  start();
  if (!host) return;
  // A fresh panel per room (UMain.pas:255): entering one undoes a close.
  if (ui.screen === 'room' && lastScreen !== 'room') closedByPlayer = false;
  lastScreen = ui.screen;
  const want = panelDetached() && ui.screen === 'room';
  if (want && (!panelWin || panelWin.closed)) panelWin = openPanelWindow();
  if (want && panelWin && !panelInWindow()) {
    home ??= { parent: panelCol.parentNode!, next: panelCol.nextSibling };
    panelWin.document.body.append(panelCol);
    ui.panelSig = null;
  } else if (!want && home && panelCol.ownerDocument !== document) {
    home.parent.insertBefore(panelCol, home.next);
    ui.panelSig = null;
  }
  const show = want && panelInWindow() && !ui.helpOpen && !closedByPlayer;
  if (show !== shown) {
    shown = show;
    host.setPanelVisible(show);
  }
  if (panelWin && panelInWindow()) {
    const title = subLang() === 'cz' ? 'Ovládání' : 'Control Panel';
    if (panelWin.document.title !== title) panelWin.document.title = title;
  }
}

/**
 * Open the panel window and make its blank document a home for the column. The shell
 * decides the window's size and place. Should the open fail, the panel stays docked, so
 * the game is never left without one.
 */
function openPanelWindow(): Window | null {
  const w = window.open('', 'ff4e-panel');
  if (!w) {
    docked = true;
    return null;
  }
  const d = w.document;
  // A named window can outlive this page (a reload): never set up on top of what it holds.
  d.head.replaceChildren();
  d.body.replaceChildren();
  const style = d.createElement('style');
  style.textContent =
    'html,body{margin:0;height:100%;background:#000;overflow:hidden}' +
    'body{display:flex;align-items:center;justify-content:center;user-select:none;-webkit-user-select:none}' +
    '#panel{display:block;cursor:pointer;touch-action:none}';
  d.head.append(style);
  d.addEventListener('contextmenu', (e) => e.preventDefault());
  // The keyboard router is on THIS window (main.ts). A copy is dispatched there, and its
  // verdict carried back, so a key typed into the panel is the same key typed into the room.
  for (const type of ['keydown', 'keyup'] as const) {
    w.addEventListener(type, (e) => {
      const copy = new KeyboardEvent(type, {
        key: e.key, code: e.code, location: e.location, repeat: e.repeat,
        shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
        cancelable: true,
      });
      window.dispatchEvent(copy);
      if (copy.defaultPrevented) e.preventDefault();
    });
  }
  // The panel's lit button and a slider drag end on a release anywhere (main.ts), and a
  // key held into the panel window must be let go when it loses the focus.
  for (const type of ['pointerup', 'pointercancel'] as const) {
    w.addEventListener(type, (e) => window.dispatchEvent(new PointerEvent(type, { pointerId: e.pointerId, isPrimary: e.isPrimary })));
  }
  w.addEventListener('blur', () => window.dispatchEvent(new Event('blur')));
  w.addEventListener('resize', () => wake());
  return w;
}
