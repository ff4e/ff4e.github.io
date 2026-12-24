/**
 * Build, sign and (optionally) upload a Google Play release of the Android app: the
 * counterpart of `release-testflight.mjs`, for Play's test tracks — internal testing (up to 100
 * testers by email, no review) or a closed test (the one a new personal developer account must
 * run, 12 testers for 14 days, before it may publish).
 *
 * ── Two bundles, one release ─────────────────────────────────────────────────
 * The app is two builds of one listing (android/app/build.gradle): `mobile` (phones and
 * tablets, the web view) on Play's mobile track, `tv` (the native host, Vulkan 1.1 required)
 * on the dedicated Android TV track. One run builds both from the same tree, with the same
 * version name; the TV's version code is the phone's plus 1 000 000 (`play-api.mjs`).
 *
 * ── Two stages, on purpose ──────────────────────────────────────────────────
 *   1. (default) — builds both release bundles, signed with the UPLOAD key, and checks them:
 *      the signature is that key's, and each module is under Play's size caps (the game's
 *      data is an install-time asset pack, android/gameassets: the base module may be 200 MB).
 *      Nothing leaves this Mac. The bundles are what to upload by hand the first time: Play
 *      takes the app's first bundle only through Play Console's web page.
 *   2. `--upload` — sends both to the chosen track through the Play Developer API and
 *      commits the edit. A REAL release to every tester on that track; never implied.
 *
 * ── The upload key ──────────────────────────────────────────────────────────
 * Play App Signing keeps the key that signs what players install; this lane signs with an
 * upload key, which Google can replace if it is lost (Play Console → App integrity). It lives
 * outside the repo: `~/.config/ff4e/play-upload.jks` (or `FF4E_PLAY_KEYSTORE`), alias `upload`,
 * its password in the macOS keychain (service `ff4e-play-upload`; or `FF4E_PLAY_KEYSTORE_PASSWORD`).
 * `--create-key` makes both, once, and prints the certificate's fingerprint.
 *
 * ── The build number ────────────────────────────────────────────────────────
 * `--build N`: the phone bundle's version code (an integer Play has not seen). With `--upload`
 * the lane asks Play for every version code it has and refuses one already used; `--build next`
 * takes one past the highest. `--version X.Y.Z` is the name players see (default: package.json's).
 *
 * ── Usage ───────────────────────────────────────────────────────────────────
 *   npm run release:play -- --create-key                       # once: the upload key
 *   npm run release:play -- --build 1                          # build and check (safe)
 *   npm run release:play -- --build next --upload              # internal testing
 *   npm run release:play -- --build next --upload --track closed   # the closed test ("alpha")
 *   npm run release:play -- --build 7 --upload --only tv       # one bundle
 *   npm run release:play -- --build next --upload --draft      # a draft release, rolled out in Play Console
 *                                                              # (Play's only kind until the app's first release)
 */
import { execFileSync, execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEnglishVoices } from './english-voices.mjs';
import {
  bundleVersionCodes, commitEdit, deleteEdit, moduleSizes, nextVersionCode, openEdit, PACKAGE, playToken,
  serviceAccountPath, setTrack, sizeProblems, trackId, TV_VERSION_OFFSET, uploadBundle,
} from './play-api.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = join(REPO, 'android');
const KEYCHAIN_SERVICE = 'ff4e-play-upload';
const ALIAS = 'upload';

const die = (msg) => {
  console.error(`\nrelease-play: ${msg}\n`);
  process.exit(1);
};

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? die(`${name} needs a value`);
};
const upload = args.includes('--upload');
const track = flag('--track') ?? 'internal';
const only = flag('--only');
if (only && only !== 'mobile' && only !== 'tv') die('--only takes mobile or tv');
const flavors = only ? [only] : ['mobile', 'tv'];

// ── The toolchain (as run-android.mjs finds it) ──────────────────────────────
const javaHome = [process.env.JAVA_HOME, '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
  '/Applications/Android Studio.app/Contents/jbr/Contents/Home'].find((p) => p && existsSync(join(p, 'bin', 'java')));
if (!javaHome) die('no JDK 21 found. `brew install openjdk@21`, or set JAVA_HOME.');
const env = { ...process.env, JAVA_HOME: javaHome, PATH: `${join(javaHome, 'bin')}:${process.env.PATH}` };
const sdk = [env.ANDROID_HOME, join(homedir(), 'Library/Android/sdk')].find((p) => p && existsSync(join(p, 'platform-tools')));
if (!sdk) die('no Android SDK found: set ANDROID_HOME.');
env.ANDROID_HOME = sdk;

// ── The upload key ───────────────────────────────────────────────────────────
const keystore = resolve(process.env.FF4E_PLAY_KEYSTORE?.trim() || join(homedir(), '.config', 'ff4e', 'play-upload.jks'));

function keyPassword() {
  if (process.env.FF4E_PLAY_KEYSTORE_PASSWORD) return process.env.FF4E_PLAY_KEYSTORE_PASSWORD;
  try {
    return execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', ALIAS, '-w'], { encoding: 'utf8' }).trim();
  } catch {
    return die(`no password for the upload key in the keychain (service ${KEYCHAIN_SERVICE}): set FF4E_PLAY_KEYSTORE_PASSWORD, or --create-key`);
  }
}

/* Passwords reach keytool and Gradle through the environment, never a command line `ps` shows. */
const withPassword = (password) => ({ ...env, FF4E_KEY_PASSWORD: password });
const fingerprint = (password) =>
  /SHA256:\s*([0-9A-F:]+)/.exec(execFileSync('keytool', ['-list', '-v', '-keystore', keystore, '-alias', ALIAS, '-storepass:env', 'FF4E_KEY_PASSWORD'],
    { env: withPassword(password), encoding: 'utf8' }))?.[1];

if (args.includes('--create-key')) {
  if (existsSync(keystore)) die(`${keystore} exists already. It is the upload key Play knows: keep it.`);
  mkdirSync(dirname(keystore), { recursive: true });
  const given = process.env.FF4E_PLAY_KEYSTORE_PASSWORD;
  const password = given || randomBytes(24).toString('base64url');
  execFileSync('keytool', ['-genkeypair', '-keystore', keystore, '-storetype', 'PKCS12', '-alias', ALIAS, '-keyalg', 'RSA',
    '-keysize', '4096', '-validity', '10000', '-storepass:env', 'FF4E_KEY_PASSWORD', '-dname', 'CN=Fish Fillets 4ever upload key'],
    { env: withPassword(password), stdio: 'ignore' });
  if (!given) execFileSync('security', ['add-generic-password', '-s', KEYCHAIN_SERVICE, '-a', ALIAS, '-w', password, '-U'], { stdio: 'ignore' });
  console.log(`upload key: ${keystore} (password ${given ? 'from FF4E_PLAY_KEYSTORE_PASSWORD' : `in the keychain, service ${KEYCHAIN_SERVICE}`})`);
  console.log(`certificate SHA-256: ${fingerprint(password)}`);
  console.log('Back the file and its password up. Losing them is recoverable (Play Console → App integrity → request an upload key reset), but slow.');
  process.exit(0);
}

// ── The build number and the version name ────────────────────────────────────
const requested = flag('--build');
if (!requested) die('usage: npm run release:play -- --build <N|next> [--upload] [--track internal|closed|NAME] [--only mobile|tv] [--version X.Y.Z]\n       npm run release:play -- --create-key');
if (requested !== 'next' && !/^[1-9]\d*$/.test(requested)) die(`--build takes a positive integer or next, not ${requested}`);
if (requested !== 'next' && Number(requested) >= TV_VERSION_OFFSET) die(`--build must stay under ${TV_VERSION_OFFSET}: the TV's codes are offset by it`);
if (requested === 'next' && !upload) die('--build next asks Play for the last version code, which needs --upload (and the service account)');
const versionName = flag('--version') ?? JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version;

// Statistics live in the website build only (src/platform/stats.ts and webAnalytics.ts, by
// build-time settings): the privacy policy says the apps send none, and this keeps that true.
for (const name of ['VITE_STATS_URL', 'VITE_CF_BEACON_TOKEN']) {
  if (process.env[name]) die(`${name} is set: the app must be built without the website's statistics`);
}

let token = null;
let edit = null;
let versionCode = Number(requested);
if (upload) {
  const account = serviceAccountPath();
  if (!existsSync(account)) die(`no service account key at ${account} (PLAY_SERVICE_ACCOUNT_JSON): see this file's header`);
  token = await playToken(account);
  edit = await openEdit(token);
  const seen = await bundleVersionCodes(token, edit);
  if (requested === 'next') versionCode = nextVersionCode(seen);
  for (const code of [versionCode, versionCode + TV_VERSION_OFFSET]) {
    if (seen.includes(code)) {
      await deleteEdit(token, edit);
      die(`version code ${code} is on Play already (latest phone code: ${nextVersionCode(seen) - 1}). Use --build next.`);
    }
  }
}
const password = keyPassword();
if (!existsSync(keystore)) die(`no upload key at ${keystore}: --create-key makes one`);
const certificate = fingerprint(password);
console.log(`version ${versionName}, code ${versionCode} (TV ${versionCode + TV_VERSION_OFFSET}); upload key ${certificate}`);

// ── Build ────────────────────────────────────────────────────────────────────
buildEnglishVoices(REPO, die); // before build:android: both bundles carry public/data/ in their asset pack
console.log('building web assets and the TV bundle…');
execSync('npm run build:android', { cwd: REPO, stdio: 'inherit', env });
const tasks = flavors.map((f) => `bundle${f === 'tv' ? 'Tv' : 'Mobile'}Release`);
console.log(`building ${tasks.join(', ')}…`);
execFileSync('./gradlew', ['--quiet', ...tasks,
  `-Pff4e.versionCode=${versionCode}`, `-Pff4e.versionName=${versionName}`,
  `-Pandroid.injected.signing.store.file=${keystore}`, `-Pandroid.injected.signing.key.alias=${ALIAS}`,
], {
  cwd: ANDROID,
  // Gradle takes a project property from ORG_GRADLE_PROJECT_<name>: the passwords, so.
  env: { ...env, 'ORG_GRADLE_PROJECT_android.injected.signing.store.password': password, 'ORG_GRADLE_PROJECT_android.injected.signing.key.password': password },
  stdio: 'inherit',
});

// ── Check ────────────────────────────────────────────────────────────────────
const bundles = flavors.map((f) => ({ flavor: f, path: join(ANDROID, `app/build/outputs/bundle/${f}Release/app-${f}-release.aab`) }));
for (const b of bundles) {
  if (!existsSync(b.path)) die(`the build produced no ${b.path}`);
  const certs = execFileSync('keytool', ['-printcert', '-jarfile', b.path], { env, encoding: 'utf8' });
  if (!certificate || !certs.includes(certificate)) die(`${b.flavor}: the bundle is not signed with the upload key (${certificate})`);
  const sizes = moduleSizes(execFileSync('zipinfo', ['-l', b.path], { encoding: 'utf8', maxBuffer: 256 * 2 ** 20 }));
  if (!sizes.gameassets) die(`${b.flavor}: the bundle has no gameassets pack (android/gameassets)`);
  const problems = sizeProblems(sizes);
  if (problems.length) die(`${b.flavor}: ${problems.join('; ')}`);
  const mb = (n) => `${(n / 2 ** 20).toFixed(0)} MB`;
  console.log(`${b.flavor}: ${b.path} — ${Object.entries(sizes).map(([m, n]) => `${m} ${mb(n)}`).join(', ')}, signed with the upload key`);
}

if (!upload) {
  console.log('\n(build only — nothing uploaded. Re-run with --upload to release to the track; the app\'s FIRST bundles go up by hand in Play Console.)\n');
  process.exit(0);
}

// ── Upload ───────────────────────────────────────────────────────────────────
try {
  for (const b of bundles) {
    const tv = b.flavor === 'tv';
    const id = trackId(track, tv);
    console.log(`uploading ${b.flavor} (${(statSync(b.path).size / 2 ** 20).toFixed(0)} MB)…`);
    const code = await uploadBundle(token, edit, b.path);
    const expected = tv ? versionCode + TV_VERSION_OFFSET : versionCode;
    if (code !== expected) throw new Error(`Play read version code ${code} from the ${b.flavor} bundle, not ${expected}`);
    await setTrack(token, edit, id, code, `${versionName} (${code})`, args.includes('--draft') ? 'draft' : 'completed');
    console.log(`  on ${id}: ${code}`);
  }
  await commitEdit(token, edit);
} catch (e) {
  await deleteEdit(token, edit);
  const hint = /draft app/i.test(String(e.detail ?? e.message))
    ? '\nPlay takes only draft releases until the app has been released once: re-run with --draft, then roll it out in Play Console.'
    : /tv:/.test(String(e.message)) ? '\nThe Android TV track needs the TV form factor added first (Play Console → Test and release → Advanced settings → Form factors).' : '';
  die(`${e.message}${hint}`);
}
console.log(`\nreleased ${versionName} to ${flavors.map((f) => trackId(track, f === 'tv')).join(' and ')} of ${PACKAGE}.`);
