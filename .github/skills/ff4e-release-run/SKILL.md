---
name: ff4e-release-run
description: Release Fish Fillets 4ever to web, TestFlight (iOS or Apple TV) or Google Play (Android phones, tablets and TV), run it in the iOS Simulator/on a connected iPhone/iPad or on an Android emulator/device, check the latest released version, or launch the web build locally in a browser — using the repo's tools/*.mjs scripts instead of re-deriving the steps. Use for "release ff4e", "ship a new web/TestFlight/Google Play build", "what version is live", "run ff4e locally/in the simulator/on Android", or "install ff4e on my phone".
---

# Fish Fillets 4ever — release/run automation

Every routine below is a single script invocation, run from a checkout of this
repo — run it and read its short, greppable result. Do not re-derive
`xcodebuild`/`gh`/`simctl` invocations by hand; that is exactly what these scripts
exist to replace.

```bash
export PATH="$HOME/.nvm/versions/node/v22.12.0/bin:/usr/local/bin:$PATH"   # Node 22 pinned
```

## 0. Check the latest released version

```bash
npm run release:web -- --current       # latest v* tag vs. what's actually live
npm run release:web -- --verify-only    # just the live version (no tag comparison)
```

`tools/release-web.mjs --current`. Fetches tags first (never answered from a stale
local cache) and reports both the newest pushed `v*` tag and the live deployed
version, flagging a mismatch (a deploy in progress, or stuck). This is the number
to check before picking the next release's `MAJOR.MINOR.PATCH`.

**One version for every platform**, `package.json`'s (`tools/app-version.mjs`): web `1.2.0` is
`1.2` in the App Store, on Apple TV and on Google Play, and `1.2.1` is `1.2.1` in all of them.
`release:web` sets it, so **release the web first, then the app lanes from that tag**; nothing
else needs editing. A version the App Store has released is closed to new builds: another app
build then needs a new version, which means a web release too. Build numbers stay each
platform's own.

## 1. Run the web build locally in a browser

```bash
npm run dev            # Vite dev server on a free port; prints the URL
npm run dev:open        # same, and opens it in the default browser automatically
npm run dev -- --port 5199   # name a port (still --strictPort; never moves silently)
```

`tools/dev-server.mjs`. Always asks the kernel for a free port rather than assuming
5173 — this repo is normally checked out as a dozen-plus git worktrees, several of
which may already have a dev server up, and a probe/harness pointed at the wrong
one reports confident nonsense (that has happened here — see `AGENTS.md`). Also
prints direct links to the dev-only tool pages under `tools/*.html` (map viewers,
comparison tools, etc). Verified working (2026-09-28): server came up, served
`200` on its printed URL, and `--open` invoked the OS's default-browser opener.

## 2. Release to web

```bash
npm run release:web -- 1.0.NN              # tag, push, watch deploy.yml, verify live
npm run release:web -- 1.0.NN --skip-gate  # skip the local FF_UI_JOBS=4 test:all gate
npm run release:web -- --verify-only       # just re-check the live version string
```

`tools/release-web.mjs`. Requires a clean `main` worktree and `gh` authenticated as
the personal account. Fails loudly (non-zero exit) if the live version after deploy
doesn't match the tag — that is a real problem (cache lag or a bad deploy), not
something to retry silently.

**This is a real, irreversible release** (a tag + push + public site update). Only
run it when explicitly asked to release/ship/publish — never as part of building or
testing other automation.

## 3. Release for iOS (TestFlight)

```bash
export ASC_KEY_ID=<key id> ASC_ISSUER_ID=<issuer id>   # the API key — see "The account" below
npm run release:testflight -- --build N              # archive only — safe, local
npm run release:testflight -- --build next           # N = one past App Store Connect's latest
npm run release:testflight -- --build N --upload      # archive AND ship to TestFlight
```

`tools/release-testflight.mjs`. `N` is the new `CFBundleVersion`. Signs the REAL bundle id
(`io.github.ff4e.fishfillets4ever`) with the paid account's Distribution
certificate — set `FF4E_TEAM=<id>` if more than one distribution team's
certificate is present.

### The account and the build number (both lanes, §3 and §3b)

- **Use the App Store Connect API key**, not Xcode's signed-in account: Xcode's session keeps
  expiring, and the export then fails with *"Failed to Use Accounts"* (several tvOS uploads
  did). Set `ASC_KEY_ID` and `ASC_ISSUER_ID` (App Store Connect → Users and Access →
  Integrations → App Store Connect API); the `.p8` is read from `ASC_KEY_PATH`, else
  `~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8`. The lanes pass it to `xcodebuild`
  (`-authenticationKeyPath/-authenticationKeyID/-authenticationKeyIssuerID`) and print
  `account: App Store Connect API key …`. Neither variable set: they fall back to Xcode's account
  and say so; only one set: they stop. **Never commit the key or its ids**; keep them in the
  shell (or a local, untracked profile).
- **What proves the key works is the build-number check**, which authenticates with it
  before anything is built. The archive-only run's local export does not: it can pass on the
  signing assets Xcode has cached even when the account is unreachable (seen 2026-12-12 with a
  wrong issuer id — `xcodebuild` logged 401s and still exported).
- **With the key, the build number is checked before anything is built**: the lane asks App
  Store Connect for that platform's highest uploaded build and refuses an `N` that is not
  higher (`--build 13` when tvOS has 13: *"not higher than 13 … use --build 14"*). `--build
  next` picks the next one. Without the key nothing is checked — look in App Store Connect
  first. If App Store Connect cannot be reached (offline, DNS), `--upload` and `--build next`
  stop; an archive-only run with a numeric `N` warns and carries on unchecked. A refused key
  (401/403) always stops.
- **The uploaded number is exactly `N`.** The export options set
  `manageAppVersionAndBuildNumber` to false; Apple's default (on) silently bumped a taken
  number — tvOS `--build 11` and `12` went up as 12 and 13. The lanes check the archived app's
  `CFBundleVersion` (and, on tvOS, the exported app's) is `N`.

**`--upload` is a real TestFlight release** and must be explicitly requested, the
same as web release. Without `--upload` the script only produces a local
`.xcarchive` (safe, reversible, nothing leaves the Mac) — use that alone to validate
a change before asking whether to actually ship it.

## 3b. Release for Apple TV (TestFlight)

```bash
export ASC_KEY_ID=<key id> ASC_ISSUER_ID=<issuer id>          # the API key, as in §3
npm run release:testflight:tvos -- --build N                 # archive only — safe, local
npm run release:testflight:tvos -- --build next              # N = one past the latest tvOS build
npm run release:testflight:tvos -- --build N --upload         # archive AND ship to TestFlight
```

`tools/release-testflight-tvos.mjs` (read its header). The Apple TV app is the native host
(`native/`), not the iOS web view: it builds `native/build/game.js`, stages the assets the
host reads (`native/tvos/stage.mjs`, ~350 MB), generates an Xcode project with CMake and
archives it (`native/tvos/build.mjs`). Same bundle id and App Store app as iOS (universal
purchase), same team, same two stages, same `--upload` rule as §3.

- **Build numbers are tvOS's own** — App Store Connect keeps each platform's versions and
  builds apart, so `N` starts at 1 and follows the last *tvOS* build, whatever iOS is at (the
  key's check asks for the tvOS builds alone).
- **The app requires tvOS 27** (Apple TV 4K 2nd gen and newer; `native/CMakeLists.txt` says
  why), so it needs an **Xcode with the tvOS 27 SDK**. Every tvOS command stops at once,
  naming what to install, when the selected Xcode's tvOS SDK is older.
- **What the user must do in App Store Connect / the developer account first** (an agent
  cannot): install that Xcode; give the lane the API key (§3, "The account") — or, without
  it, sign Xcode in to the developer account (Xcode → Settings → Accounts; the local export
  fails with "No Accounts" / "Failed to Use Accounts" otherwise); accept
  the current Program License Agreement at developer.apple.com (the export fails with "PLA
  Update available" until then — seen 2026-11-24), and add the tvOS platform to the app (app
  page → "+" beside the platforms
  → tvOS) before the first `--upload`. No Apple TV needs to be registered: the archive is
  unsigned with its entitlements stamped on, and the export signs it with an App Store
  profile, which needs no device.
- Archive-only runs also export LOCALLY and check the signing (Apple Distribution, App Store
  profile, the iCloud key-value entitlement), so a clean archive-only run means `--upload`
  will be signed right.

Without signing, to check the build alone:

```bash
npm run native:tvos                     # device build, signing off: compiles and links?
npm run native:tvos -- --simulator      # Apple TV Simulator build
```

## 3c. Release for Android (Google Play)

```bash
npm run release:play -- --create-key                       # once: the upload key (keychain)
npm run release:play -- --build N                          # build + check both bundles — safe, local
npm run release:play -- --build next --upload              # internal testing (Play's "qa" + "tv:qa")
npm run release:play -- --build next --upload --track closed   # the closed test ("alpha")
npm run release:play -- --build next --upload --draft      # a draft release (until the app's first release)
npm run build:play-assets -- --out ~/ff4e-play-assets      # the listing's graphics and screenshots
```

`tools/release-play.mjs` (read its header) and `tools/play-api.mjs`. One run builds two
bundles from one tree: `mobile` (phones and tablets, the web view) for Play's mobile track and
`tv` (the native host) for the Android TV track (`tv:` track ids), the TV's version code
`N + 1 000 000`. Both are signed with the **upload key** (`~/.config/ff4e/play-upload.jks`,
password in the keychain; Play App Signing holds the real key). The check stage verifies the
signature and Play's per-module size caps: the game's data is an install-time asset pack
(`android/gameassets`) because the base module may be 200 MB at most. Same two stages and the
same `--upload` rule as §3. `VITE_STATS_URL`
and `VITE_CF_BEACON_TOKEN` must be unset (the apps send no statistics).

- **The service account** (`--upload` only): Google Cloud → a service account → JSON key, at
  `~/.config/ff4e/play-service-account.json` (or `PLAY_SERVICE_ACCOUNT_JSON`), invited in
  Play Console → Users and permissions with release permission for the app.
- **Not released yet — paused until there is an Android device.** Before the first Play
  release: put the Android section back into `public/privacy.html` (written and then held back
  so the website would not describe an app that does not exist: `git show 1fcc38b --
  public/privacy.html`), and pass Play's device check — the account owner signs in to the Play
  Console app once on a physical Android 10+ phone (any phone, borrowed is fine).
- **What the user must do in Play Console first** (an agent cannot): create the developer
  account (personal; identity verification takes days); create the app
  (`io.github.ff4e.fishfillets4ever`, game, free); add the **Android TV** form factor (Advanced
  settings → Form factors); fill in the App content forms (privacy policy
  `https://ff4e.github.io/privacy.html`, ads: none, data safety: no data collected, content
  rating, target audience); upload the **first** bundles by hand (internal testing → create
  release, both the phone and the TV track) — the API takes only later ones; add testers' Google
  accounts (an email list) and send them the opt-in link.
- **A new personal account cannot publish to production** until a closed test has had **12
  testers opted in for 14 days in a row**. Internal testing (up to 100 testers, no review) is
  the TestFlight-like lane meanwhile; testers install from the Play Store app after opting in.
- **No Android device needed to check a bundle**: TESTING.md, "The Android app", installs it
  with bundletool on an emulator exactly as Play splits it.

## 4. Run in the iOS Simulator

```bash
npm run run:sim                              # build + boot + install + launch
npm run run:sim -- --skip-web                # native only, when dist/ is current
npm run run:sim -- --device "iPad Pro 13-inch (M5)"   # pick a specific simulator
```

`tools/run-simulator.mjs`. Fully safe to run freely — no Apple ID, team or
provisioning involved; the Simulator signs everything locally. Prefers an
already-booted simulator so repeat runs in one session don't keep rebooting.
Verified working end-to-end (2026-09-28): build, install, launch all succeeded and
`simctl launch` returned a live PID.

### The Apple TV Simulator

SDL GPU (Metal) does not start there: the app shows an alert saying so. What can run is the
startup probe — the bundle, the store, the assets and the sound, no GPU:

```bash
npm run native:tvos -- --simulator
xcrun simctl boot "Apple TV 4K (3rd generation)"
xcrun simctl install "Apple TV 4K (3rd generation)" native/build/tvos/xcode-sim/Release-appletvsimulator/FishFillets.app
xcrun simctl launch --console-pty "Apple TV 4K (3rd generation)" io.github.ff4e.fishfillets4ever --startup-probe
```

It ends with `startup probe: ok — …`. (Needs the tvOS 27 Simulator SDK and runtime, as above.) Needs the tvOS Simulator runtime
(`xcodebuild -downloadPlatform tvOS`, ~3.8 GB) — which every tvOS build needs anyway: actool
will not compile the asset catalog for tvOS without it.

## 4b. Run on an Android emulator or device

```bash
npm run run:android                          # build web + debug apk, install, launch
npm run run:android -- --skip-web            # apk only, when the synced assets are current
npm run run:android -- --avd <name>          # boot that emulator when nothing is attached
npm run run:android -- --tv                  # the Android TV app (the native host, TvActivity)
```

`tools/run-android.mjs`. A debug build signed with the SDK's debug key: no keystore or
Play account involved. Needs a JDK 21 and the Android SDK (its header lists where it
looks). Uses a device or emulator already attached to adb, else boots an AVD (with `--tv`,
one whose name says tv). Builds the native library for that device's ABI only. The Android
testing notes are in TESTING.md, "The Android app"; the TV's in native/README.md, "Android TV".

## 5. Run on a locally connected iPhone/iPad

```bash
npm run build:device                 # build web assets, then build + install
npm run build:device -- --skip-web   # native only, when dist/ is current
FF4E_TEAM=ABCDE12345 npm run build:device     # if several teams have certificates
FF4E_DEVICE=<udid> npm run build:device       # if detection misses the device
```

`tools/device-build.mjs` — already existed; not rewritten. Installs onto a real,
locally-connected iPhone or iPad via FREE Apple-ID personal-team provisioning, under
a deliberately THROWAWAY bundle id (`io.github.ff4e.devbuild`) — never the real one.
Read the file's own header comment before touching it; it documents why the
throwaway id exists (free provisioning permanently claims whatever bundle id it
signs, with no way to release it again). `findDevice()`'s platform filter is `'iOS'`,
which also matches connected iPads, so this covers both device types as-is.

## The one shared trap: `safe.bareRepository`

This environment's `safe.bareRepository=explicit` git setting breaks Xcode's Swift
Package Manager cache resolution (SPM stashes its package cache as a bare git repo
under derived data). Verified 2026-09-28 building for the Simulator — it fails even
with `-scmProvider xcode` alone. `release-testflight.mjs` and `run-simulator.mjs`
both work around it with a narrow, single-command `GIT_CONFIG_VALUE_0=all` override
on just their `xcodebuild` child process — never a global git config change. If
`build:device` ever hits the same "cannot use bare repository … safe.bareRepository
is 'explicit'" error, the same narrow override is the fix; that script has not been
touched to preserve its existing verified behavior.

## Never do without being explicitly asked

- Actually tag/push/release the web build, `--upload` a TestFlight build (iOS or tvOS), or
  `--upload` a Google Play release.
- Change `device-build.mjs`'s throwaway bundle id, or sign the real id with a free
  personal-team certificate.
- Commit anything from these scripts' output (archives, derived data, logs) —
  they all write outside the repo (`/tmp`, a tempdir, or `$TMPDIR`).
