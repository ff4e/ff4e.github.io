/**
 * What the two TestFlight lanes share: the iOS app's (`release-testflight.mjs`) and the Apple
 * TV app's (`release-testflight-tvos.mjs`). Both sign the same bundle id with the paid team's
 * certificate, and both upload the same way — an export with `destination: upload` — only when
 * asked with `--upload`. Read `release-testflight.mjs`'s header for where the method comes from.
 *
 * Both reach the developer account the same way too: with the App Store Connect API key when
 * `ASC_KEY_ID`/`ASC_ISSUER_ID` are set (`asc-api.mjs` says why), else through Xcode's signed-in
 * account. With the key a lane also checks the build number against App Store Connect before it
 * archives, and the export keeps that number as it is (`manageAppVersionAndBuildNumber` off:
 * left on, Apple's default, it silently bumped a taken number — tvOS `--build 11` and `12` went
 * up as 12 and 13).
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { latestBuildNumber, resolveAscAuth, xcodeAuthArgs } from './asc-api.mjs';

export const BUNDLE_ID = 'io.github.ff4e.fishfillets4ever';

/** Print `msg` as `tool`'s failure and exit non-zero. */
export const dieAs = (tool) => (msg) => {
  console.error(`\n${tool}: ${msg}\n`);
  process.exit(1);
};

const sh = (cmd, opts = {}) => execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();

/**
 * `--build N|next` (the new CFBundleVersion, or one past App Store Connect's latest) and
 * `--upload` from `argv`. `null` when `--build` is missing or neither a positive integer nor `next`.
 */
export function parseBuildArgs(argv) {
  const i = argv.indexOf('--build');
  const build = i !== -1 ? argv[i + 1] : null;
  if (!build || !(build === 'next' || /^[1-9]\d*$/.test(build))) return null;
  return { args: argv, upload: argv.includes('--upload'), build };
}

/** `parseBuildArgs` of the command line; dies with `usage` without a usable `--build`. */
export function parseArgs(die, usage) {
  const parsed = parseBuildArgs(process.argv.slice(2));
  if (!parsed) die(usage);
  return parsed;
}

/**
 * The build number to archive: `requested` (`N` or `next`) against `latest`, App Store Connect's
 * highest for the platform (`null` when unknown — no key). `{ build }` or `{ error }`.
 */
export function pickBuildNumber(requested, latest) {
  if (requested === 'next') {
    if (latest == null) return { error: '--build next needs the App Store Connect API key (ASC_KEY_ID, ASC_ISSUER_ID) to know the latest build.' };
    return { build: String(latest + 1) };
  }
  if (latest != null && Number(requested) <= latest) {
    return { error: `--build ${requested} is not higher than ${latest}, the latest build App Store Connect has for this platform: use --build ${latest + 1} (or --build next).` };
  }
  return { build: requested };
}

const PLATFORM_NAME = { IOS: 'iOS', TV_OS: 'tvOS' };

/**
 * What to do when the build-number check could not ask App Store Connect: `{ fatal, message }`.
 * A refused key (401/403) always stops, with the credentials hint. Anything else — offline, DNS,
 * a 5xx — stops an `--upload` or a `--build next`, and lets an archive-only run with a numeric
 * `--build` carry on unchecked, with a warning.
 */
export function ascCheckFailure(e, { upload, requested, name }) {
  const cause = e.cause?.code ?? e.cause?.message;
  const reason = cause ? `${e.message} (${cause})` : e.message;
  const head = `could not read the latest ${name} build from App Store Connect: ${reason}`;
  if (e.status === 401 || e.status === 403) {
    return { fatal: true, message: `${head}\nCheck ASC_KEY_ID, ASC_ISSUER_ID and that the key is not revoked.` };
  }
  if (upload) return { fatal: true, message: `${head}\nAn upload needs the build-number check: try again once App Store Connect is reachable.` };
  if (requested === 'next') return { fatal: true, message: `${head}\n--build next needs it: give a number, or try again once App Store Connect is reachable.` };
  return { fatal: false, message: `warning: ${head}\nArchive only, so carrying on: --build ${requested} is NOT checked against App Store Connect.` };
}

/**
 * Settle how the lane reaches the account and which build number it archives: print the method,
 * and with the key ask App Store Connect for `platform`'s latest build (`IOS`, `TV_OS`) and
 * refuse a number that is not higher (`ascCheckFailure` when it cannot ask). Returns `{ auth, buildNumber }`; `auth` is `null` for
 * Xcode's account.
 */
export async function settleAuthAndBuild({ requested, upload, platform, die }) {
  let auth;
  try {
    auth = resolveAscAuth();
  } catch (e) {
    die(e.message);
  }
  const name = PLATFORM_NAME[platform] ?? platform;
  let latest = null;
  if (auth) {
    if (!existsSync(auth.keyPath)) die(`no App Store Connect API key at ${auth.keyPath} (ASC_KEY_ID ${auth.keyID}). Set ASC_KEY_PATH, or put the .p8 there.`);
    console.log(`account: App Store Connect API key ${auth.keyID} (${auth.keyPath})`);
    try {
      latest = await latestBuildNumber(auth, BUNDLE_ID, platform);
      console.log(`latest ${name} build in App Store Connect: ${latest || 'none'}`);
    } catch (e) {
      const failure = ascCheckFailure(e, { upload, requested, name });
      if (failure.fatal) die(failure.message);
      console.warn(`\n${failure.message}\n`);
    }
  } else {
    console.log("account: Xcode's signed-in account (ASC_KEY_ID/ASC_ISSUER_ID unset). The build number is NOT checked against App Store Connect.");
  }
  const picked = pickBuildNumber(requested, latest);
  if (picked.error) die(picked.error);
  return { auth, buildNumber: picked.build };
}

/**
 * The export options: App Store Connect, automatic signing, to `destination` (`export` or
 * `upload`), and the build number left as archived.
 */
export const exportOptionsPlist = ({ team, destination }) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>teamID</key><string>${team}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>destination</key><string>${destination}</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
`;

/** What to try when a step that reached the account failed, by how it reached it. */
export const accountHint = (auth) =>
  auth
    ? `With the API key ${auth.keyID}: a 401 / "Unable to authenticate" is a wrong ASC_ISSUER_ID or a revoked\n` +
      'key (App Store Connect → Users and Access → Integrations); "Cloud signing permission error" is a key\n' +
      'whose role may not manage signing (an Admin key can).'
    : '"No Accounts" / "Failed to Use Accounts": Xcode\'s account session is missing or expired — sign it in\n' +
      'again (Settings → Accounts), or better, use the API key: set ASC_KEY_ID and ASC_ISSUER_ID.';

/** `key` in the Info.plist of the one app in `archivePath`. */
function archivedInfo(archivePath, key) {
  const apps = join(archivePath, 'Products', 'Applications');
  const app = readdirSync(apps).find((f) => f.endsWith('.app'));
  if (!app) throw new Error(`no .app in ${apps}`);
  return execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', join(apps, app, 'Info.plist')], { encoding: 'utf8' }).trim();
}

const checkArchived = (key) => (archivePath, expected, die) => {
  let got = '';
  try {
    got = archivedInfo(archivePath, key);
  } catch (e) {
    die(`could not read the archived app's ${key}: ${e.message}`);
  }
  if (got !== expected) die(`the archived app's ${key} is ${got}, not ${expected}.`);
  console.log(`archived ${key}: ${got}`);
};

/** Die unless the archive's app carries `expected` as its build number, or as its version. */
export const checkArchivedBuildNumber = checkArchived('CFBundleVersion');
export const checkArchivedVersion = checkArchived('CFBundleShortVersionString');

/** `CFBundleVersion` of the app inside an exported `.ipa`. */
export function ipaBuildNumber(ipaPath) {
  const plist = execFileSync('unzip', ['-p', ipaPath, 'Payload/*.app/Info.plist']);
  return execFileSync('plutil', ['-extract', 'CFBundleVersion', 'raw', '-o', '-', '-'], { input: plist, encoding: 'utf8' }).trim();
}

/**
 * Find a Distribution (not Development) codesigning identity's team.
 * Mirrors `device-build.mjs`'s `findTeam()`, but filters for "Apple Distribution"
 * — the free personal-team certificate `findTeam()` looks for cannot sign an
 * App Store archive at all.
 */
export function findDistributionTeam(die) {
  if (process.env.FF4E_TEAM) return process.env.FF4E_TEAM;
  let out = '';
  try {
    out = sh('security find-identity -v -p codesigning');
  } catch {
    /* handled below */
  }
  const names = [...out.matchAll(/"(Apple Distribution[^"]*)"/g)].map((m) => m[1]);
  const teams = [];
  for (const name of names) {
    try {
      const pem = execFileSync('security', ['find-certificate', '-c', name, '-p'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const subject = execFileSync('openssl', ['x509', '-noout', '-subject'], {
        input: pem,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const ou = subject.match(/OU\s*=\s*([A-Z0-9]{10})/);
      if (ou) teams.push(ou[1]);
    } catch {
      /* unreadable cert */
    }
  }
  const unique = [...new Set(teams)];
  if (unique.length === 0) {
    die(
      'No "Apple Distribution" certificate on this Mac.\n\n' +
        'This requires the PAID Apple Developer account, unlike npm run build:device.\n' +
        'Open Xcode with the enrolled Apple ID, select the App target → Signing &\n' +
        'Capabilities, and let Xcode create a Distribution certificate for the real\n' +
        `team, or set FF4E_TEAM=<id> if you already know it.`,
    );
  }
  if (unique.length > 1) die(`Several distribution teams found: ${unique.join(', ')}. Pick one: FF4E_TEAM=<id> ...`);
  return unique[0];
}

/**
 * Export `archivePath` for App Store Connect into a local folder (`destination: export`) and
 * return the folder. Nothing leaves this Mac: this is how an archive-only run proves the App
 * Store signing (certificate, profile, entitlements) works before anything is uploaded.
 */
export function exportArchiveLocally({ archivePath, archiveDir, team, auth, cwd, env, die }) {
  const exportOptionsPath = join(archiveDir, 'ExportOptions-local.plist');
  const exportPath = join(archiveDir, 'export');
  writeFileSync(exportOptionsPath, exportOptionsPlist({ team, destination: 'export' }));
  try {
    execFileSync(
      'xcodebuild',
      ['-exportArchive', '-archivePath', archivePath, '-exportOptionsPlist', exportOptionsPath, '-exportPath', exportPath,
        '-allowProvisioningUpdates', ...xcodeAuthArgs(auth)],
      { cwd, stdio: 'inherit', env },
    );
  } catch {
    die(
      'the local App Store export failed — xcodebuild output above says why. Nothing was uploaded.\n' +
        `${accountHint(auth)}\n"PLA Update available": accept the new Program License Agreement at\n` +
        'developer.apple.com. See native/README.md, "Apple TV" → Signing.',
    );
  }
  return exportPath;
}

/**
 * Export `archivePath` straight to App Store Connect (`destination: upload`). A REAL,
 * irreversible TestFlight release: call it only behind an explicit `--upload`.
 */
export function uploadArchive({ archivePath, archiveDir, team, auth, cwd, env, die }) {
  console.log('\nexporting + uploading to App Store Connect…');
  const exportOptionsPath = join(archiveDir, 'ExportOptions.plist');
  writeFileSync(exportOptionsPath, exportOptionsPlist({ team, destination: 'upload' }));
  try {
    execFileSync(
      'xcodebuild',
      ['-exportArchive', '-archivePath', archivePath, '-exportOptionsPlist', exportOptionsPath, '-allowProvisioningUpdates',
        ...xcodeAuthArgs(auth)],
      { cwd, stdio: 'inherit', env },
    );
  } catch {
    die(
      'export/upload failed — xcodebuild output above says why. The archive is preserved; re-run --upload once the issue is fixed.\n' +
        accountHint(auth),
    );
  }
}
