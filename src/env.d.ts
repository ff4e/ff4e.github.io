/// <reference types="vite/client" />

// Build-time constants injected by Vite `define` (see vite.config.ts).
declare const __APP_VERSION__: string;
declare const __BUILD_HASH__: string;
declare const __BUILD_DATE__: string;

// Build env consumed by the platform layer (never by engine/game logic).
interface ImportMetaEnv {
  /** Origin of the play-statistics Worker (stats/); when set, a production build reports
   *  room visits to it. Absent in dev and in the app builds, which then send nothing. */
  readonly VITE_STATS_URL?: string;
}
