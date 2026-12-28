/**
 * The version players see, on every platform: `package.json`'s, which `npm run release:web`
 * sets and tags. The website shows it whole (`1.2.0`); the stores leave out a zero patch
 * (`1.2`, then `1.2.1`), as the App Store releases always have.
 *
 * Each lane used to have its own — a hand edit of the Xcode project, a flag, a default of 1.0 —
 * so one day's builds went out as web 1.0.64, iOS 1.1.2 and Apple TV 1.0.1. Build numbers are
 * still each store's own.
 */
import { readFileSync } from 'node:fs';

export function storeVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error(`package.json's version is ${version}: want MAJOR.MINOR.PATCH`);
  return version.replace(/\.0$/, '');
}

export const appVersion = () =>
  storeVersion(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);

/** The version in a built page's code (`version:"1.2.0"`, `v1.2.0`), or null. */
export const versionInBundle = (js) =>
  (/version:"?(\d+\.\d+\.\d+)"?/.exec(js) ?? /Fish Fillets 4ever v(\d+\.\d+\.\d+)/.exec(js))?.[1] ?? null;
