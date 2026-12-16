/**
 * The desktop room window takes the shape of what it shows, as the original's did.
 *
 * `TRoom.Init` sized the room window to the room it loaded, `ClientWidth:=BMScreen.Width`
 * (URoom.pas:1390-1393), and the map window was 640x480 (UMain.pas:690-691): there was no
 * margin around the picture, because the window WAS the picture. Here the shell keeps the
 * window at the content's proportions, so a resize changes how big the game is drawn rather
 * than how much black surrounds it, and a new room keeps that size per cell and changes the
 * window's shape instead (`desktop/main.cjs`).
 *
 * Only while the panel is a window of its own (`panelDetached`): docked, the panel shares
 * the row, and in full screen the screen's shape is not the player's to choose.
 */
import { desktopHost, type DesktopContentSize } from '../platform/desktopHost.js';
import { MAP_W, MAP_H } from '../render/worldMap.js';
import { stageRow } from './dom.js';
import { roomLoading } from './framePacing.js';
import { cutscene, room } from './gameState.js';
import { panelDetached } from './panelWindow.js';
import { ui } from './screenState.js';
import { roomGeometry } from './stageGeometry.js';

let sent: string | null = null;

/** Is the window being kept at the content's shape? The layout then fills it (loadingUi.ts). */
export function windowFitsContent(): boolean {
  return panelDetached() && typeof desktopHost()?.setContentSize === 'function';
}

/** Tell the shell the content's native size, when it changes. Every frame; a no-op off the desktop. */
export function syncWindowFit(): void {
  const host = desktopHost();
  if (!host?.setContentSize) return;
  // A room still loading is drawn black and `room` is the previous one: keep the last shape.
  if (ui.screen === 'room' && roomLoading) return;
  const size = windowFitsContent() ? contentSize() : null;
  const key = size ? `${size.w}x${size.h}+${size.extraW}x${size.extraH}` : 'free';
  if (key === sent) return;
  sent = key;
  host.setContentSize(size);
}

function contentSize(): DesktopContentSize {
  const native = ui.screen === 'room' && room && !cutscene
    ? { w: roomGeometry(room).nativeW, h: roomGeometry(room).nativeH }
    : { w: MAP_W, h: MAP_H };
  // Whatever of the page is not the stage row (the developer bar, say) is outside the shape.
  const extraW = stageRow ? Math.max(0, window.innerWidth - stageRow.clientWidth) : 0;
  const extraH = stageRow ? Math.max(0, window.innerHeight - stageRow.clientHeight) : 0;
  return { ...native, extraW, extraH };
}
