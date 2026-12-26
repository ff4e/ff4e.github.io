/**
 * Which of the world map's four corner "buttons" are buttons in this host.
 *
 * The mask answers for all four everywhere (`WorldMap.cornerAction`). Exit is the one that
 * depends on where the game runs: only the desktop app can quit. Anywhere else that corner
 * is inert — it does not light, point, tick or click — and the `ai` map is drawn without
 * its label (src/render/worldMapAi.ts, from the same `canQuit`).
 */
import { canQuit } from '../platform/desktopHost.js';
import type { MapAction } from '../render/worldMap.js';

/** The corner button that answers at a point, given the one the mask has there. */
export function liveMapCorner(action: MapAction | null): MapAction | null {
  return action === 'exit' && !canQuit() ? null : action;
}
