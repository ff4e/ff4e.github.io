/**
 * Build + install + launch the Android app on an emulator or a connected device — the
 * Android counterpart of `run-simulator.mjs`. The `mobile` flavor (the web view); with `--tv`
 * the `tv` flavor instead (the native host, TvActivity), on a TV emulator if it has to boot one.
 * Installing the other flavor over one replaces it: they share the application id.
 *
 * Builds a DEBUG apk (signed with the SDK's debug key, so it needs no keystore and no
 * Play account), installs it over any previous debug build and starts it. Progress and
 * saves survive a reinstall: `adb install -r` keeps the app's data.
 *
 * ── What it needs, and where it looks ──────────────────────────────────────────
 *   - A JDK 21: `JAVA_HOME`, else Homebrew's `openjdk@21`, else Android Studio's bundled
 *     JBR.
 *   - The Android SDK: `ANDROID_HOME`, else `~/Library/Android/sdk` (Android Studio's
 *     default). Gradle installs the platform, build tools, NDK and CMake it is missing by
 *     itself (the TV's native library: android/tv/build.gradle pins them); the
 *     emulator and a system image are `sdkmanager "emulator"
 *     "system-images;android-36;google_apis;arm64-v8a"` and `avdmanager create avd`.
 *
 * ── Which device ───────────────────────────────────────────────────────────────
 * A device or emulator already attached to adb is used as it is (`--serial` picks one when
 * there are several). With nothing attached it boots an emulator: the AVD `--avd` names,
 * else the first one `emulator -list-avds` lists (with `--tv`, the first whose name says tv).
 *
 * ── Usage ──────────────────────────────────────────────────────────────────────
 *   npm run run:android                       # build web + apk, install, launch
 *   npm run run:android -- --skip-web         # apk only, when the synced assets are current
 *   npm run run:android -- --avd ff4e-tablet  # boot that emulator if nothing is attached
 *   npm run run:android -- --serial emulator-5556
 *   npm run run:android -- --tv               # the TV app (TvActivity)
 */
import { execFileSync, execSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = join(REPO, 'android');
const APP_ID = 'io.github.ff4e.fishfillets4ever';
// Where assemble<Flavor>Debug leaves the apk: `outputs/`, or with an injected ABI (below) — Android
// Studio's per-device build — `intermediates/`. The newer of the two is this build's.
// One flavor per Play track (app/build.gradle): `mobile`, the web view; `tv`, the native host.
const flavor = () => (tv ? 'tv' : 'mobile');
const APKS = () => [`outputs/apk/${flavor()}/debug/app-${flavor()}-debug.apk`, `intermediates/apk/${flavor()}Debug/app-${flavor()}-debug.apk`]
  .map((p) => join(ANDROID, 'app/build', p));
const newestApk = () => APKS().filter((p) => existsSync(p)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];

const die = (msg) => {
  console.error(`\nrun-android: ${msg}\n`);
  process.exit(1);
};

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? die(`${name} needs a value`);
};
const skipWeb = args.includes('--skip-web');
const tv = args.includes('--tv');
const avdName = flag('--avd');
let serial = flag('--serial');

/** The environment Gradle and the SDK tools need, found rather than assumed. */
function androidEnv(env = process.env) {
  const javaHome = [
    env.JAVA_HOME,
    '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
    '/usr/local/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
  ].find((p) => p && existsSync(join(p, 'bin', 'java')));
  const sdk = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(homedir(), 'Library/Android/sdk')]
    .find((p) => p && existsSync(join(p, 'platform-tools')));
  if (!javaHome) die('no JDK 21 found. `brew install openjdk@21`, or set JAVA_HOME.');
  if (!sdk) die('no Android SDK found. Set ANDROID_HOME, or install platform-tools with sdkmanager.');
  return {
    ...env,
    JAVA_HOME: javaHome,
    ANDROID_HOME: sdk,
    PATH: [join(javaHome, 'bin'), join(sdk, 'platform-tools'), join(sdk, 'emulator'), env.PATH].join(':'),
  };
}

const env = androidEnv();
const adb = (...a) => execFileSync('adb', serial ? ['-s', serial, ...a] : a, { env, encoding: 'utf8' });

function attached() {
  return execFileSync('adb', ['devices'], { env, encoding: 'utf8' })
    .split('\n').slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([id, state]) => id && state === 'device')
    .map(([id]) => id);
}

async function bootEmulator() {
  const avds = execFileSync('emulator', ['-list-avds'], { env, encoding: 'utf8' }).split('\n').filter(Boolean);
  const avd = avdName ?? (tv ? avds.find((a) => /tv/i.test(a)) : avds.find((a) => !/tv/i.test(a))) ?? avds[0];
  if (!avd) die('no device attached and no emulator (AVD) to boot. Create one with avdmanager.');
  if (!avds.includes(avd)) die(`no AVD named "${avd}". Available: ${avds.join(', ')}`);
  console.log(`booting emulator ${avd}…`);
  spawn('emulator', ['-avd', avd, '-no-snapshot-save'], { env, detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 180; i++) {
    const ids = attached().filter((id) => id.startsWith('emulator-'));
    for (const id of ids) {
      const done = execFileSync('adb', ['-s', id, 'shell', 'getprop', 'sys.boot_completed'], { env, encoding: 'utf8' }).trim();
      if (done === '1') return id;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  die('the emulator did not finish booting in three minutes.');
}

if (!skipWeb) {
  console.log('building web assets…');
  execSync('npm run build:android', { cwd: REPO, stdio: 'inherit', env });
} else if (!existsSync(join(ANDROID, 'app/src/main/assets/public/index.html'))) {
  die('--skip-web was passed but android/app/src/main/assets/public is empty. Run without it once.');
} else {
  // The TV's JS bundle is seconds to build and never worth running stale.
  execSync('node native/build-js.mjs', { cwd: REPO, stdio: 'ignore', env });
}

if (!serial) {
  const ids = attached();
  if (ids.length > 1) die(`several devices attached (${ids.join(', ')}); pick one with --serial.`);
  serial = ids[0] ?? (await bootEmulator());
}

// The TV's native library for this device's ABI only: three ABIs take three times as long.
const abi = adb('shell', 'getprop', 'ro.product.cpu.abi').trim();
console.log(`building the apk (native: ${abi})…`);
const started = Date.now();
const task = `assemble${tv ? 'Tv' : 'Mobile'}Debug`;
execFileSync('./gradlew', ['--quiet', task, `-Pandroid.injected.build.abi=${abi}`], { cwd: ANDROID, env, stdio: 'inherit' });
const APK = newestApk();
if (!APK) die('the build produced no apk');
if (statSync(APK).mtimeMs < started - 1000) console.log('(the apk was up to date)');

console.log(`installing on ${serial}…`);
// -t: a per-ABI build is marked test-only (it is Android Studio's deploy path).
adb('install', '-r', '-t', APK);
adb('shell', 'am', 'start', '-n', `${APP_ID}/.${tv ? 'TvActivity' : 'MainActivity'}`);
console.log(`launched. Logs: adb -s ${serial} logcat -s ${tv ? 'ff4e SDL/APP' : 'Capacitor/Console chromium'}`);
