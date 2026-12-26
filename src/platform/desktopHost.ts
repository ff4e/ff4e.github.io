/**
 * The desktop (Electron) host, as the game sees it: one object the shell's preload script
 * puts on `window.ff4eDesktop` (`desktop/preload.cjs`). In a browser, or in the
 * Capacitor apps, it is absent and every caller treats that as "not the desktop app".
 *
 * It is the only thing in `src/` that knows the desktop shell exists, and it carries no
 * behaviour: the shell owns the operating-system windows and the menu, and the game owns
 * what goes in them (`src/app/panelWindow.ts`).
 */

/** What the shell tells the game. */
export type DesktopPanelEvent =
  /** The player closed the panel window. The shell has hidden it, not destroyed it. */
  | { type: 'closed' }
  /** The menu's "Show Control Panel". */
  | { type: 'show' }
  /** The menu's "Control Panel in Room Window" checkbox changed. */
  | { type: 'docked'; value: boolean }
  /** The room window entered or left full screen. */
  | { type: 'fullscreen'; value: boolean };

/** The room window's content, in native px, plus the page chrome outside it in CSS px. */
export interface DesktopContentSize {
  readonly w: number;
  readonly h: number;
  readonly extraW: number;
  readonly extraH: number;
}

export interface DesktopHost {
  /** The persisted "Control Panel in Room Window" choice, at launch. */
  readonly panelDocked: boolean;
  /** Ask the shell to show (without taking focus) or hide the panel window. */
  setPanelVisible(visible: boolean): void;
  /**
   * Keep the room window at this content's shape, or let it be any shape (null). Optional:
   * a shell from before it existed simply does not offer it.
   */
  setContentSize?(size: DesktopContentSize | null): void;
  /** Quit the app. Optional for the same reason. */
  quit?(): void;
  /** Subscribe to the shell's panel events. */
  onPanelEvent(listener: (event: DesktopPanelEvent) => void): void;
}

/** The desktop host, or null anywhere else. */
export function desktopHost(): DesktopHost | null {
  return (globalThis as { ff4eDesktop?: DesktopHost }).ff4eDesktop ?? null;
}

/**
 * Can the game quit itself? Only in the desktop app: a browser tab cannot be closed from
 * inside, and a phone or TV app must not. The map's EXIT corner exists exactly where it can.
 */
export function canQuit(): boolean {
  return typeof desktopHost()?.quit === 'function';
}
