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

export interface DesktopHost {
  /** The persisted "Control Panel in Room Window" choice, at launch. */
  readonly panelDocked: boolean;
  /** Ask the shell to show (without taking focus) or hide the panel window. */
  setPanelVisible(visible: boolean): void;
  /** Subscribe to the shell's panel events. */
  onPanelEvent(listener: (event: DesktopPanelEvent) => void): void;
}

/** The desktop host, or null anywhere else. */
export function desktopHost(): DesktopHost | null {
  return (globalThis as { ff4eDesktop?: DesktopHost }).ff4eDesktop ?? null;
}
