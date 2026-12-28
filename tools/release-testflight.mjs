/**
 * Archive and (optionally) upload a new TestFlight build.
 *
 * Method verified against real prior art: ten manual uploads across
 * `ff4e-ios-build*` worktrees (see `fish_fillets_ios_release/PROGRESS.md`), most
 * recently build 10's receipt: "xcodebuild exportArchive with destination upload
 * and automatic signing; fixed build number" (`ios-build10-upload.json`). This
 * script is that same method, scripted, so it does not get re-derived by hand
 * every time.
 *
 * ── Two stages, on purpose ──────────────────────────────────────────────────
 *   1. `-archive` (default) — builds a signed `.xcarchive`. Safe and reversible:
 *      nothing leaves this Mac.
 *   2. `--upload` — exports from that archive straight to App Store Connect via
 *      `-exportOptionsPlist` with `destination: upload` (no separate `altool`/
 *      `notarytool` step needed). This is a REAL, irreversible TestFlight
 *      release and must be explicitly requested; it is never implied by
 *      running this script without the flag.
 *
 * ── `-scmProvider xcode` + the `safe.bareRepository` override ───────────────
 * This environment's `safe.bareRepository=explicit` git setting breaks Xcode's
 * SPM package cache resolution (verified 2026-09-28 building for the
 * Simulator: fails even with `-scmProvider xcode` alone). The working fix is a
 * narrow, single-command override — `GIT_CONFIG_VALUE_0=all` — applied only to
 * the `xcodebuild` child process below, never globally.
 *
 * This deliberately signs the REAL bundle id (`io.github.ff4e.fishfillets4ever`),
 * unlike `device-build.mjs`'s throwaway id — TestFlight builds must ship under
 * the app's real identifier. That means this requires the paid Apple Developer
 * account's Distribution certificate/team, not the free personal-team one
 * `device-build.mjs` uses; the two must never be confused.
 *
 * ── The account and the build number ───────────────────────────────────────
 * The archive (automatic signing) and the upload reach the developer account with the App
 * Store Connect API key when ASC_KEY_ID/ASC_ISSUER_ID are set, else through Xcode's signed-in
 * account (`asc-api.mjs` says why the key). With the key the lane first asks App Store Connect
 * for the latest iOS build and refuses a `--build` that is not higher (`--build next` takes
 * the one after it); the export keeps the number as archived (`testflight-lib.mjs`).
 *
 * The version is `package.json`'s (`app-version.mjs`), given to `xcodebuild` over the project's
 * own `MARKETING_VERSION`, which only local builds use.
 *
 * ── Usage ───────────────────────────────────────────────────────────────────
 *   npm run release:testflight -- --build 11              # archive only (safe)
 *   npm run release:testflight -- --build next            # one past App Store Connect's latest (key only)
 *   npm run release:testflight -- --build 11 --upload      # archive AND upload
 *   FF4E_TEAM=ABCDE12345 npm run release:testflight -- --build 11 --upload
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { appVersion } from './app-version.mjs';
import { xcodeAuthArgs } from './asc-api.mjs';
import { buildEnglishVoices } from './english-voices.mjs';
import {
  accountHint,
  BUNDLE_ID,
  checkArchivedBuildNumber,
  checkArchivedVersion,
  dieAs,
  findDistributionTeam,
  parseArgs,
  settleAuthAndBuild,
  uploadArchive,
} from './testflight-lib.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const die = dieAs('release-testflight');

const { upload, build } = parseArgs(
  die,
  'usage: npm run release:testflight -- --build <N|next> [--upload]\n\nN is the new CFBundleVersion (integer), higher than the last iOS build uploaded. With the API key\n' +
    '(ASC_KEY_ID, ASC_ISSUER_ID) the lane checks that, and `next` picks it; without, check App Store Connect first.',
);

// The privacy policy says the apps send no statistics (src/platform/stats.ts, webAnalytics.ts).
for (const name of ['VITE_STATS_URL', 'VITE_CF_BEACON_TOKEN']) {
  if (process.env[name]) die(`${name} is set: the app must be built without the website's statistics`);
}

const { auth, buildNumber } = await settleAuthAndBuild({ requested: build, upload, platform: 'IOS', die });

buildEnglishVoices(REPO, die); // before build:ios, whose staging copies public/ into the app
console.log('building web assets…');
execSync('npm run build:ios', { cwd: REPO, stdio: 'inherit' });

const team = findDistributionTeam(die);
const version = appVersion();
console.log(`signing as distribution team ${team}, version ${version} build ${buildNumber}`);

const archiveDir = mkdtempSync(join(tmpdir(), 'ff4e-archive-'));
const archivePath = join(archiveDir, `FishFillets-${buildNumber}.xcarchive`);

try {
  execSync(
    [
      'xcodebuild',
      '-scheme App',
      '-configuration Release',
      `-archivePath "${archivePath}"`,
      // See header: this Mac's safe.bareRepository=explicit setting has broken
      // Xcode's default SPM package resolution before.
      '-scmProvider xcode',
      '-allowProvisioningUpdates',
      ...xcodeAuthArgs(auth).map((a) => `"${a}"`),
      `DEVELOPMENT_TEAM=${team}`,
      `PRODUCT_BUNDLE_IDENTIFIER=${BUNDLE_ID}`,
      `MARKETING_VERSION=${version}`,
      `CURRENT_PROJECT_VERSION=${buildNumber}`,
      'CODE_SIGN_STYLE=Automatic',
      'archive',
    ].join(' '),
    {
      cwd: join(REPO, 'ios/App'),
      stdio: 'inherit',
      // Narrow override for this one command only — see header comment.
      env: { ...process.env, GIT_CONFIG_VALUE_0: 'all' },
    },
  );
} catch {
  die(`archive failed — xcodebuild output above says why. If it is signing:\n${accountHint(auth)}`);
}

if (!existsSync(archivePath)) die(`archive step reported success but ${archivePath} is missing.`);
console.log(`\narchive created: ${archivePath}`);
checkArchivedBuildNumber(archivePath, buildNumber, die);
checkArchivedVersion(archivePath, version, die);

if (!upload) {
  console.log(
    '\n(archive only — no upload performed. Re-run with --upload to actually ship this build to TestFlight.)\n',
  );
  process.exit(0);
}

uploadArchive({
  archivePath,
  archiveDir,
  team,
  auth,
  cwd: join(REPO, 'ios/App'),
  env: { ...process.env, GIT_CONFIG_VALUE_0: 'all' },
  die,
});

console.log(`\n✅ ${version} build ${buildNumber} uploaded. Archive kept at: ${archivePath}\n`);
