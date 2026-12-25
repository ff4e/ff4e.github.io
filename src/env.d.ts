/// <reference types="vite/client" />

// Build-time constants injected by Vite `define` (see vite.config.ts).
declare const __APP_VERSION__: string;
declare const __BUILD_HASH__: string;
declare const __BUILD_DATE__: string;

// Build env consumed by the platform layer (never by engine/game logic).
interface ImportMetaEnv {
  /** Origin of the play-statistics Worker (stats/); when set, a production build reports
   *  page and room visits to it. Absent in dev and in the app builds, which then send nothing. */
  readonly VITE_STATS_URL?: string;
  /** The website's Cloudflare Web Analytics token. Absent likewise. */
  readonly VITE_CF_BEACON_TOKEN?: string;
}
