# Contributing / repo hygiene

This is the **single source of truth** for Fish Fillets 4ever. All development happens here;
there is no separate private repo. Keep it clean and public-safe.

## Identity

- Commit with the **personal** GitHub identity `mobratil` / `martin.obratil@gmail.com`.
  Never commit or push with an enterprise/work account.
- If pushing with `gh`, ensure the personal account is active first:
  `gh auth switch --user mobratil`.

## Commit hygiene — no private trailers

- **Do not add a `Copilot-Session:` trailer** (or any session-id / internal trailer) to commits
  in this repo. A `Co-authored-by: Copilot …` line is fine, but the session UUID must not leak.
- Do not commit absolute personal paths, work email addresses, internal tooling references,
  or task-hub artifacts (briefings, progress logs, `.copilot/` / `.claude/` session state).
  These are also blocked by `.gitignore` as a backstop.

## Keeping the maps honest

[`MAP.md`](MAP.md) carries navigation maps — one for `src/app/`, one for `src/render/`. Their whole value is that
a reader trusts them enough to open one file instead of reading a directory, so a map that has drifted is
worse than no map: it sends people confidently to the wrong place.

Both are **directory maps**: one row per file, saying what that file owns. If you add, delete or rename a
file in either directory, add or remove its row in the same PR.

`test/readme-map.test.ts` checks both maps in both directions — nothing listed that is gone, nothing
present that is unlisted — so a forgotten row fails `npm test` rather than rotting silently.

**There used to be a third kind: a line-range map of `src/app/main.ts`**, generated from `//#region`
markers by `tools/gen-map.mjs`. It existed because the app was one 5 897-line file and there was no other
way to open a part of it. The app is 44 files now, so the map is a directory listing and the generator is
gone. The `//#region` markers stayed — `tools/region-graph.mjs` measures the dependencies between them,
and they are useful to grep — but nothing derives line numbers from them any more. The test rejects a new
line-range map: if a file is big enough to want one, split it instead.

## Assets & licensing

- Everything shipped under `public/data/` descends from ALTAR's original 1998 Fish Fillets data,
  **GPL-released in 2002** — the same basis the fillets-ng project stands on. The whole repo is
  GPL-2.0-or-later.
- The original `*.avi` movie files are **build source only**; the site ships the transcoded
  `*.mp4` produced by `tools/build-movies.mjs`. `public/data/{Writes,Program,256col}/` are
  runtime/staging/original-binary dirs and are intentionally not tracked.
- The one exception is the **English voice-over**: `public/data/Sound/en/` is not 1998 data and is
  not tracked. The deploy and the app release lanes build it from `tools/voiceover/takes/`, speech generated with ElevenLabs
  (a paid plan) in voices designed for this project. No original recording was uploaded or cloned.
  See `tools/voiceover/README.md`.

## Native audio on Mac

The iOS app running on Apple Silicon can reject AAC/MP3 in Web Audio even when the
same files decode in native `AVAudioFile`. `src/platform/audioDecode.ts` routes only
that host through `AudioDecodePlugin`, returning float PCM WAV to Web Audio for its
normal resampling. Browsers and iPhone/iPad keep their existing decoder. The shipped
audio, voice trimming and music loop points are unchanged; decode failures still
propagate instead of substituting silence.
`nativeAudioTiming.ts` makes the bridge's input copy sample-accurate: the staged
MP4 edit duration is millisecond-rounded, which otherwise makes Core Audio cut
real samples off the end. AAC payloads and the encoder-priming edit stay intact.

## Native App Store reviews

`src/app/storeReview.ts` requests the store's review prompt (Apple's, or Google Play's on
Android) after the 4th, 12th and 30th distinct genuine solve, only in the native apps.
Replays, demonstrations, developer auto-solves and cheats do not queue requests. The request waits two seconds on the map, after
any win dialogue/story page; leaving the map or still being busy when the delay expires
skips that opportunity. Restarting, loading or otherwise rebuilding the room also
discards a pending opportunity, including during the win countdown.
Existing progress is not backfilled on launch. `ff.reviewMilestone` stores the highest
attempted milestone across launches, not proof of a displayed prompt or submitted rating.
Apple controls presentation (including its limits and the user's review-request setting);
TestFlight does not display the prompt. See [Apple's guidance](https://developer.apple.com/documentation/storekit/requesting-app-store-reviews).
Google Play likewise keeps a quota, and shows nothing to a build not installed from Play.

`src/platform/storeReview.ts` lazily loads Capacitor only for the native host and calls
the app-local `StoreReviewPlugin.swift`, registered in `SafeAreaBridgeViewController`, or on
Android `StoreReviewPlugin.java` (Google Play's in-app review), registered in `MainActivity`.
No third-party review plugin is needed. The web build does not request reviews.

## Deploy

- Pushing a `v*` tag triggers the GitHub Actions Pages build (see `.github/workflows/`).
  The live site is https://fishfillets.net/.

The web build is published to **GitHub Pages** via `.github/workflows/deploy.yml` (build on
a pushed version tag `v*`, then Pages deploy — or run it manually via *workflow_dispatch*). It
installs ffmpeg and builds the English voice packages (`npm run build:voices-en`, about two minutes).
Because `copyPublicDir` is disabled (see `vite.config.ts`),
`tools/stage-pages-assets.mjs` copies `public/*` into `dist/` (dereferencing the `public/data`
symlink) and writes `.nojekyll` before the Pages artifact is uploaded. The workflow also sets
`VITE_STATS_URL`, which makes the website report page and room visits to the **play-statistics Worker**
in [`stats/`](stats/README.md); without it, as in dev and in the app builds, nothing is sent
(see `src/platform/stats.ts`). `VITE_CF_BEACON_TOKEN` likewise turns on **Cloudflare Web
Analytics** (`src/platform/webAnalytics.ts`). The build stamps `__APP_VERSION__` / `__BUILD_HASH__` /
`__BUILD_DATE__` (logged to the console at boot).

Vite builds two HTML entry points: the game at `/` and the project page at
`/about.html`. `src/entry.ts` checks the temporary iPhone/iPad browser pause before
dynamically importing the game. Both pages use `src/platform/browserAvailability.ts`;
set its `IOS_BROWSER_PAUSED` switch to `false` when browser play is restored, and
update the static availability copy and tests in the same change. The `capacitor:`
native host is always exempt. Device detection is best-effort (iOS user agents,
plus a touch-capable Mac signature for desktop-mode iPadOS), not an access-control
boundary; layout classification in `deviceGate.ts` stays unchanged.
