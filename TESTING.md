# Tests

How this port is checked, and what each net actually proves. [`AGENTS.md`](AGENTS.md) has the short
version — the table of how much checking a given change needs, and the warning that a parity probe
cannot catch a refactor that moves the oracle. This file is the detail behind it.

Moved out of `README.md` unedited.

Automated, deterministic, **non-AI** (no LLM/vision at runtime — plain assertions):

    npm test        # unit + physics (Vitest, headless, no browser, no game data needed)
    npm run test:ui # browser/integration (Playwright; builds the app and serves it)
    npm run test:ui -- cheat options   # ...or just the probes whose name matches
    npm run test:all # typecheck + unit + UI, in sequence, fail-fast (the full gate)
    npm run test:solutions # just the solvability net (also part of npm test)

`npm run test:all` chains `typecheck && test && test:ui` — the full gate, and what to run
before opening a PR (it stops at the first failing phase). For smaller changes AGENTS.md
has a table of how much checking is actually warranted; a docs-only change needs none of this.

The full UI suite is ~315 s, so for the inner loop pass a pattern and run only what your
change can break; a filtered run prints `PARTIAL RUN` and is explicitly not a gate. See
CONTRIBUTING.md for how much checking a given change actually needs, and for the
`KNOWN_FLAKY` retry rule.

`test-marketing.mjs` covers the production About page, responsive layout, links,
no-JavaScript content, and the temporary iPhone/iPad browser redirect before any game
bundle, game data or save writes. `browserAvailability.test.ts` pins the device policy,
including desktop-mode iPadOS and the native `capacitor:` exemption.

`test-phone-boots.mjs` uses a supported Android user agent and checks spinner-only startup before scripts run, centered and
accessible, plus touch-specific start/skip labels and real intro gestures on phones
in both orientations, tablets and desktops. `test-intro.mjs` retains the desktop
wording checks; `test-map-loading.mjs` covers spinner-only startup through the initial
map-art wait and contextual loading messages on later waits.

`touchButtons.test.ts` pins the tablet order: Map, Save, Load, Restart, Options, Undo.
`test-touchbar.mjs` checks rendered order in portrait and both landscape bar positions,
as well as Undo/Restart effects; phone markup and corner controls remain separately covered.

`test-native-menu.mjs` checks default skin/icon activation in phone/tablet browsers,
then pairs the shared skin on/off on the same DOM: 15 viewport/safe-area
configurations, exact control geometry and unskinned-pixel
restoration, the original Options face on phones and tablets, reduced motion, forced colors,
and stable warm/green room accents. The only paired geometry exceptions are the
explicit shared phone insets: 24px top/bottom on wider portraits, 24px minimum
landscape margins, and the corresponding reduction in overflow-menu height.
Both landscape cutout sides, zero insets and compact scrolling menus are covered.
The indicator follows the same inset shifts as Map and Undo. The probe measures
the actual rustic corner radius, requires at least 8px of modeled curved-glass
clearance, and retains the island/home-indicator spacing and reachable overflow.
`__ff.previewNativeMenu()` is used only for the
paint comparison, not for browser activation. Run against an
isolated dev server with `FF_UI_PORT=<port> node tools/test-native-menu.mjs`;
`FF_NATIVE_EVIDENCE=<directory>` saves before/after screenshots.
`nativeMenuPalette.test.ts` covers palette extraction and neutral scenery. Physical
iOS appearance remains a device check.
`FF_UI_PORT=<dev-port> node --import tsx tools/build-native-menu-palette.mjs`
checks all 72 fixed accents against static AI wall artwork; `--write` regenerates
`src/data/nativeMenuHues.ts` for visual review after an artwork change.

`activeFishIndicator.test.ts` covers selection handover and
visibility without changing engine state, plus idempotent phone/tablet reparenting.
Button activation delegates to the room-tap action, releases pointer focus and
retains keyboard focus. `touchSwipe.test.ts` pins the shared Space down/up pair.
`test-active-fish-indicator.mjs` uses
normal browser boot, with no native-host mock or preview initializer:
both fish pictures, swaps, Undo, rotation, bottom-left placement, subtitle/control
clearance, menu hiding and real taps on the badge and play area. All nine
viewport/inset cases must match the other corner buttons' computed appearance,
icon size and alignment, and have no housing connector. Captions must keep an 8px
gap above the indicator in portrait or beside it in landscape; each measurement
waits for the previous caption glyph to disconnect after a rotation.
It also toggles browser
device metrics and touch emulation after desktop boot, checking phone activation,
new icons, desktop restoration and no duplicate badge across repeated toggles.
Pointer-only transitions at a fixed viewport must return the full stage width to
phone gameplay and restore the desktop panel's original usable dimensions, without
a resize event. Real map-corner clicks verify that changing mode with Options open
does not leave an invisible modal or require Escape to recover.
Its tablet helper covers portrait and both landscape bar edges, safe-area insets,
room-colored 52x48px shells with 32px fish art, and at least 8px clearance from
all six unchanged buttons on full-size tablets. Compact-window cases retain a
tablet-sized physical screen, require non-overlapping safe-area-cleared 44px
targets, and exercise Map and fish-button taps. It checks swaps, exit handover, Options/map hiding and
repeated live tablet/phone transitions using the same DOM badge and selection.
Both layouts exercise real taps, mouse clicks and Enter/Space activation, requiring
one switch, no movement and appropriate focus retention. An exited partner cannot
be selected by the button.
`touchButtons.test.ts` covers initialization ordering, effective mode changes,
indicator routing/visibility, faithful Options cleanup, and preserving open Options/credits when appropriate.
`FF_FISH_EVIDENCE=<directory>` saves screenshots. This is a browser layout test;
check native appearance on a phone and tablet before release.

`test-tier-recovery.mjs` checks failed-asset cache eviction with an explicit
same-page tier request. Re-entering from a held map launch can join the existing
launch without reaching the loader, so it is not a cache oracle. Reload recovery
is checked separately, and the fatal screen must remain visible until reload.

`typecheck`, the unit suite and `vite build` also run in CI on every push
(`.github/workflows/checks.yml`). The browser probes do not — not for lack of data
(`public/data/` is committed) but because the suite takes ~6 minutes and the `test-gl-*`
probes need macOS/Metal. A few unit tests still default to a private extraction of the
original game (`~/.cache/ffng-orig`, via `$FFNG_DATA` / `$FF_DATA_DIR`) and skip without
it — `rooms.test.ts`, `gral-pushout.test.ts`, `render-parity.test.ts`,
`enhanced-mapping.test.ts` — 146 assertions that skip without any data. (The count used to
read 148, the extra two being `it.skip`s for rooms in `KNOWN_DIVERGENT`, which skipped even
with data; that set is empty now.) The solvability net used to be among them and no longer
is; the others could be unskipped the same way.

### What actually guarantees the rooms are still solvable

`npm test` replays 70 recorded reference solutions through the shared step-engine and asserts
each room ends won, with no death and no blocked move — the whole set in under a second. It
runs **in CI on every push**, and locally in every `npm test`.

It did not always. Until recently the replays were gated on a *private* extraction of the
original game at `~/.cache/ffng-orig`, so CI skipped every one of those assertions on every push and still
reported green. The premise was wrong: the room data is not withheld from this repo. ALTAR
GPL-released the Fish Fillets data in 2002 (see [CONTRIBUTING.md](./CONTRIBUTING.md)), all 72
`Graphic/*.ffr` are tracked under `public/data/` because the site ships them, and they are
byte-identical to a private extraction. `test/gameData.ts` resolves the directory — `$FFNG_DATA`
still overrides it — and missing data is now a **failure**, not a skip.

Three tests hold the net together:

- `test/solutions.test.ts` — the replays, plus a guard that asserts all 70 rooms it is about to
  replay are present and readable, so the file cannot contribute zero coverage while the run
  reports success. It also pins how much of each recording is consumed, because the replay stops
  at the win and would otherwise never look at what follows it.
- `test/solutionsCoverage.test.ts` — the inventory: 71 recordings, 70 mapped, 0 known
  divergences, 70 clean, every mapping pointing at a distinct real room. Dropping a mapping
  fails here even with no room data at all.
- `test/solutionsCorpus.test.ts` — whether a recording is *possible* before asking whether the
  port replays it. A fish's X changes only through its own recorded left/right move, so a
  recording's horizontal span lower-bounds the width of the room it came from. CHODBA #56 spent
  months filed as a port bug while its recording needed 1398 columns of a 34-column room.

The promise is "every room with a clean recorded solution is still solvable" — **70 of 72**, and
the two left are ZAVER #71 and SCORE #72, the ending and results screens, which are not puzzles.
So every playable room in the game is covered, and none is skipped: `KNOWN_DIVERGENT` is empty.
The coverage line is printed on every run and the uncovered rooms are pinned by name in the
coverage test, rather than rounded away. See [`KNOWN_ISSUES.md`](./KNOWN_ISSUES.md).

It reached that only with a second corpus. The recordings came from one collection, which was
missing seven levels — read for years as "no solution exists", and for two rooms written up as
a reason one never could. Brian Raiter's archive has every level of both games; six of its
seven relevant recordings replayed clean unmodified.

WIN #68 was one of the last to join, and not for want of a recording: `gspec=5` turned out to change
gameplay, not just the render (`URoom.pas:24825-24928`), and the corpus recording had to be
reordered because FFNG hands control to the elderly fish two moves before the Delphi trigger
fires — see `test/fixtures/solutions/README.md`.

### Randomness in the unit suite

The game keeps the original's real randomness (Pascal's `random`, `URoom.pas`): `Script.random`
(`src/core/script.ts`) calls `Math.random()` and no game behaviour was changed for the tests.
The unit suite instead installs a **seeded** `Math.random` from `test/rng.setup.ts`, so a unit
failure always means a real defect and never a 1-in-100 draw. Every draw the port makes at
runtime goes through `Math.random` — the room scripts, the ZX band width, the sound-variant
pick, the host's lip-sync and blink — so the one swap covers all of them.

- **A stream per test**, seeded from the test's file + name, so a test never depends on how many
  draws the tests before it happened to make. The seed is installed by `beforeAll`/`beforeEach`,
  so it covers hooks and test bodies; a draw in a file's module body or a `describe` callback
  runs before any hook and is *not* seeded (no file does this today). Tests within a file must
  run serially — `test.concurrent` would share one stream.
- **Where the code under test takes an `rnd`, inject it.** `StepEngine`, `ambient`, `hooks` and
  `lode-game` all accept a random function, and several tests pass `{ random: () => 0 }`. That
  stays the house style, and the pins below do *not* reach those draws, because they never call
  `Math.random`. The seeded global is the floor for everything that has no seam.
- **A test that needs a draw to go one way says so**, with `pinRandomLowest()` (every draw is
  `0`, so `random(100) < 1` is certain) or `pinRandomHighest()` (every draw is `n - 1`, so it is
  impossible). Both are exact for every `n` the port uses. See `test/kajuta1.test.ts` for the
  two sides of one draw.
- **Never stub `Math.random` to a constant.** The idle-chatter picker redraws until it gets a
  group different from the last three (`src/core/chatter.ts:235-237`, `URoom.pas:3370`), so a
  constant spins forever and hangs the suite. Both pins stay varied by construction, which is
  why they exist instead of `vi.spyOn(Math, 'random')` — and a test in `test/rng.test.ts` fails
  if a direct stub comes back.
- **`FF_TEST_SEED`** (default `1`) picks the base seed. Sweep the suite through different draw
  sequences after touching anything RNG-adjacent:

      npm run test:seeds              # seeds 1..100
      FF_SEEDS=500 npm run test:seeds

  A fixed seed proves reproducibility; a sweep proves the tests do not depend on which way a
  draw went. A failing test prints the `FF_TEST_SEED=... npx vitest run ...` line that
  reproduces it. Run a sweep on an **idle** machine: it is hundreds of full suites back to
  back, and under heavy load the suite's default 5s per-test timeout can trip on the slowest
  tests (`render-parity`), which looks like a sweep failure but is the contention class, not a
  draw. Re-run the reported seed in isolation before believing it.
- **The UI suite is deliberately left on real randomness.** `npm run test:ui` drives the built
  app in a browser, where the randomness is part of what is being validated; `setupFiles` is
  vitest-only and does not reach it.

### How the UI suite runs — read this before adding a probe

`tools/run-ui-tests.mjs` builds the app (`vite build`, ~2s), serves the result on a port it
picks for that run, and runs the probes **concurrently**. It used to run them one at a time,
each in its own cold Chromium, which took ~15 minutes; the pool is what turns roughly half an
hour of probe time into **~5–6 minutes** of wall clock, with the same probes and the same
assertions.

- **A fresh server on a per-run port.** The runner always serves the build it just made and
  never adopts a server that happens to be listening (reusing a stale dev server on 5173 once
  hid an SPA-fallback regression). The port is asked of the OS per run, so several worktrees of
  this repo can run the suite at the same time; the fixed port this used to use made the second
  run abort with "port already in use", or — worse — tore the first run's server down mid-suite
  and produced bogus `Failed to fetch` failures that passed when re-run alone. Set `FF_UI_PORT`
  to pin a port; a clash on a pinned port is then a hard error rather than something to route
  around.
- **A worker pool** runs `FF_UI_JOBS` probes at once (default: `round(cores × 0.6)`, floored at 2 and capped at 8 — more is
  counterproductive, because the game clock is wall-clock driven and slows under load). Each
  probe is still its own `node` process with its own browser context, so the isolation probes
  rely on (localStorage, saved games) is unchanged. Output is buffered per probe.
- **Two shared browser servers** (plain, and ANGLE for the WebGL probes) are launched once and
  advertised over `FF_WS_PLAIN` / `FF_WS_ANGLE`. Get a browser with `launchBrowser()` from
  `ui-lib.mjs`, never `chromium.launch()` — run a probe by hand and it launches its own.
- **Wait on conditions, never on the clock.** Use `waitRoom()`, `waitTicks()` and
  `selectRoom()` from `ui-lib.mjs`. A fixed `waitForTimeout` and a timeout sized just above a
  wait's nominal duration both become races once eight probes share the machine: the game clock
  is wall-clock driven and never fast-forwards, so under load a fixed sleep silently buys fewer
  game ticks than it did when it was written. Legacy `waitForTimeout` calls still exist in older
  probes; prefer `waitTicks()` in anything you touch.
- **`screen() === 'room'` does not mean your room is up.** `enterRoom()` flips the screen
  synchronously but loads asynchronously; act in that window and the room build landing a
  moment later discards what you did. `waitRoom()`/`selectRoom()` gate on `__ff.roomLoading()`
  and `__ff.roomNum()` for you.
- **`waitForFunction(fn, { timeout })` silently ignores that timeout** — options are the
  *third* argument; as the second it is taken as the predicate's `arg`, leaving the 30s default.
  Most existing probes still use the two-argument form (harmlessly, since 30s is more generous
  than what they ask for); new and touched code should use the three-argument form.
- If a probe asserts on **wall-clock behaviour** (frame rate, tick rate, animation pacing,
  per-frame motion), add it to `EXCLUSIVE` in the runner so it gets the machine to itself.
  Do not relax its bounds instead.

- **`npm run test:solutions`** (`test/solutions.test.ts`, also run by `npm test` and so by CI):
  the **solvability net** — replays each room's known-good FFNG solution move-string through
  the shared step-engine and asserts each ends **won, no death, 0 blocked**, off the repo's own
  `public/data` (`$FFNG_DATA` overrides). All 70 mapped solutions pass — every playable room in
  the game. The two rooms without a recording are the ending and results screens; see
  [`KNOWN_ISSUES.md`](./KNOWN_ISSUES.md).

  A solution is **room data**: it lives on the room's `RoomScript` as `solution`, out of the
  generated `src/rooms/solutions.ts` (`npm run gen-solutions`), keyed by the same `Jmeno` as
  the script registry. `test/fixtures/solutions/*.moves` is the staging area the generator
  reads, and `test/solutionsData.test.ts` pins the two byte-for-byte so they cannot drift.
  Resolving the ambiguous FFNG-slug → room match at generation time is the point: the running
  game never looks it up. To add a recording: drop `<slug>.moves` in the staging area, pin it
  in `test/solutionsMapping.ts`, run `npm run gen-solutions`, and move the pinned counts in
  `test/solutionsCoverage.test.ts` in the same change.

- **`test/solutionsCorpus.test.ts`**: asks whether a recording is even POSSIBLE before asking
  whether the port replays it. A fish's X moves only on its own recorded left/right move, so a
  recording's horizontal span is a lower bound on the width of the room it came from. This is
  what CHODBA #56 needed: it sat filed as a port bug while its little fish swept 1398 columns
  of a 34-column room.

- **`test/solutionsCoverage.test.ts`**: the inventory half of that net — pins the corpus
  (71 recorded / 70 mapped / 0 divergent / 70 clean), names the 2 rooms with no recording, and
  checks every mapping points at a distinct real room. Needs no room data at all, so a room
  quietly losing its solution fails even in a stripped checkout. `test/solutionsSource.ts` is the
  single accessor for where recordings live, so the assertions survive them moving into the room
  modules.

- **`npm test`** (`test/*.test.ts`, ~1 800 assertions): the move-record helpers, the `goanim` Anim-string
  interpreter, the **physics/mechanics** (movement, pushing, the light/heavy push rules, gravity/falling,
  stacking, **crushing/death** — heavy-on-fish, a box falling onto a fish, a box shoved sideways onto the
  fish, a fish stepping down under its carried box; and the counter-cases that must *not* crush — plus
  exit/win incl. swimming to the edge — via synthetic rooms in `test/roomBuilder.ts`), automatic
  selection of the remaining fish after animated and instant-replay exits (`test/exit-selection.test.ts`),
  held-input handover without reselecting an exited fish (`test/touchSwipe.test.ts`), the world-map
  **`updatuj_soutez` progression** (linear unlock, branch enable, cheat-solve still unlocks), the **`FArray`
  grid query** + the **SCHODY** slug state machine (water/solid/push → distinct frames), the **KNIHOVNA**
  global arrays (`roompole` rotation + `globpole` crystals), the `universal` agent, `.dir`-driven doors and
  the `setBusy` primitive, the **`StdSmrt` death commentary** (Depth-gated survivor lines, the +8-tick fire
  window), and a corpus test that parses all 72 real rooms and checks their load settle (auto-skips when the
  game data isn't present; point `$FFNG_DATA` at the extracted `MAINDIR` to run it).
- **`npm run test:ui`** (`tools/test-*.mjs`, ~90 probes): the HUD (render + hit-test + button dispatch), the
  world map (compositing + node hit-test + branch unlock + navigation), the map/room **audio lifecycle**
  (menu music, `KillSnd` + dialogue-clear on leaving), per-room music, the fixed-timestep clock + dialogue
  pacing, lip-sync heads, save/restart determinism, the faithful **input map** (arrow keys move the active
  fish, Space swaps, 1/2 select, right-click steps toward the cursor, click-select is silent), **exit/win**
  (first fish out → remaining fish active, stale fish-specific controls ignored;
  both fish out → solved → recorded in the progression), the **cheat codes** (the `X`-armed entry machine and
  every code, typed on the real keyboard — including `xwemaketherulez` returning to the map with the room
  recorded as cheat-solved and its successor still unlocked), the **Tetris minigame** (launch from a room and
  the map, its own clock, the room frozen underneath, the controls, the persistent hiscore), **save gating**
  (`CanSave` — a dead fish refuses `F2` and the panel button, and greys the button out), **`cas_hry`**
  (per-room play time banked on room close, map time excluded, surviving a reload),
  **SCHODY**/**KNIHOVNA** end-to-end smoke tests (each room's Programky runs many ticks against real game data
  without error), the **ambient idle chatter** (`StdKecej` — the x03 bank loads, a chatter timer exists in
  ported and unported rooms, and forcing it due speaks a line), and the **death model** (`StdSmrt` — a lone
  death keeps the survivor playing + speaks a line; both dead auto-restarts). Each drives the app through the
  deterministic `__ff` debug hooks and hard-fails on any bad assertion or console error. (The per-room music
  test decodes a ~5 MB WAV and can flake under machine load — re-run in isolation.)

### The iOS app: what has to be tested by hand, and how

The suites above all run against the web build. The Capacitor wrapper adds a layer none of
them see — the WKWebView's own quirks, the launch screen, the safe area, haptics — and
every bug found there so far was invisible to the Simulator, the browser, or both. This is
how to get at them.

Both paths below start from a normal `npm run build:ios` (Vite build + `cap sync`), which
`build:device` does for you.

#### Simulator: fast, free, and lies about audio

    xcrun simctl list devices available | grep iPhone       # pick a UDID
    xcrun simctl boot <sim-udid>
    cd ios/App && xcodebuild -project App.xcodeproj -scheme App \
      -configuration Debug -destination "id=<sim-udid>" \
      -derivedDataPath /tmp/dd build CODE_SIGNING_ALLOWED=NO
    xcrun simctl install <sim-udid> /tmp/dd/Build/Products/Debug-iphonesimulator/App.app
    xcrun simctl launch --console-pty <sim-udid> io.github.ff4e.fishfillets4ever

`--console-pty` puts the web view's `console.log` in your terminal, which is the only
practical way to see what the app thinks it is doing. `xcodebuild` must be run from
`ios/App`. Backgrounding, to reproduce anything about leaving the app, is
`xcrun simctl launch <sim-udid> com.apple.mobilesafari`, and coming back is relaunching our
own bundle id.

The id above is the **shipping** one, which is safe here and only here: a Simulator install
claims nothing. The device block below deliberately uses a different, throwaway id, and the
two must not be swapped — see the warning there.

Use the Simulator for layout, navigation and anything visual. **Do not trust it about
audio.** It shares the Mac's audio stack rather than emulating iOS's, so an interrupted
context recovers there by itself — the app-switcher bug fixed in `audio.ts` reproduces only
on hardware, and the Simulator cheerfully showed a healthy clock while a real iPhone was
silent. It never draws the launch screen either, and it has no haptics.

#### Device: the only place some of this is visible

    npm run build:device

`tools/device-build.mjs` builds, signs and installs onto the one connected iPhone. It uses
free provisioning, so no paid Apple Developer membership is needed — but read the header of
that file before changing it, because free provisioning claims whatever bundle id it signs
**permanently and with no way to release it**. That is why it builds as a throwaway
`io.github.ff4e.devbuild` and never the shipping id. The profile expires after 7 days; when
the app stops opening, run it again. First install also needs
*Settings → General → VPN & Device Management → your Apple ID → Trust*.

To watch the JS console on the device, which is what actually solved the audio bug:

    xcrun devicectl list devices                            # the udid you want is the
                                                            # hardwareProperties one
    xcrun devicectl device process launch --console --terminate-existing \
      --device <device-udid> io.github.ff4e.devbuild

Capacitor prefixes the app's own lines with `⚡️  [log] -`. Reinstalling ends the session.
A "JS Eval error" at startup is pre-existing and harmless.

Things only the device can answer, and which therefore have to be checked by hand after any
change that could touch them:

- **audio across an interruption** — switch to another app and back, take a call, or invoke
  Siri; the music and effects must come back on their own, with no touch. See the long
  comment on `onStateChange` in `src/audio/webAudioBackend.ts` for why the context cannot simply be
  asked whether it is healthy.
- **the launch screen**, which the Simulator never draws.
- **haptics** — push a fish into a wall; the blocked move should tap back.
- **the safe area** on a notched phone, in both orientations, entering a room directly
  rather than rotating into it. Rotating republishes the insets and hides the bug class
  that `SafeAreaBridgeViewController` exists to fix, so rotation is not a test.
- **phone corner controls**: Map, More and Undo have 56px targets and 32px icons.
  The bottom-left fish indicator shares their size and appearance; taps on its
  picture must still use the ordinary screen-tap fish switch.
  In each landscape direction, confirm the 24px minimum corner placement clears both the
  physical housing and rounded glass; open More and reach all four actions without
  overlapping the housing or Undo. Short landscapes (under 390px tall) retain full
  side insets. In portrait >=390px wide, Map and More sit beside the island with
  24px minimum top and side margins; check their rounded corners and that the menu opens below the
  cutout. Undo and the fish indicator sit 24px above the bottom at 24px side margins;
  confirm their rounded outlines stay clear of the glass and centered home indicator.
  Narrower portraits retain the below-cutout fallback. Browser coverage
  models a 200px landscape / 214px portrait central housing envelope, not the
  device's actual cutout, so this check still needs hardware.
- **portrait captions** in KUFRIK: the Czech movement tutorial should flow across the
  safe screen width above Undo in balanced lines, rather than five short fragments
  in a narrow column or a single-word tail.
  Rotate with the caption visible: landscape stays beside Undo; the font stays 20px
  in enhanced/AI, words remain complete, and the original bitmap row breaks do not
  force additional phone lines. Classic and tablet/desktop captions are unchanged.
  Landscape uses a compact 26px line pitch and 2px message gap, with the resting
  glyph boxes about 9px (7px including the outline) above the physical bottom edge,
  independent of the home-indicator inset. The iPhone layout probe measures this
  with 0px, 20px and 34px bottom insets, both housing sides, and AI rotation back
  to portrait. The wave and outline must not clip. The home bar can briefly overlap
  landscape captions when visible; using its reserved area is intentional.
  Portrait retains its 30px pitch, 4px message
  gap and clearance above the button row. Rotation changes spacing without
  rebuilding the glyphs or restarting their waves.
  Portrait captions use 16px side margins (or larger safe-area insets); a 402px
  viewport provides 370px for text. The gentle wave follows reading order across
  source-row breaks, without changing direction or clipping at the bottom. Rotate
  mid-wave: phone glyphs reflow without replaying their entrance. New messages and
  partial expiry must not restart the surviving glyphs. Check a long Czech line,
  an overlong word, and a cutscene in both enhanced and AI.
  Let a multiline caption expire from the top: the remaining words must stay at
  exactly the same positions, with no rebalancing, sliding or new wave. Each
  displayed line must disappear as a whole, never leave half a sentence behind.
  Change fonts during partial expiry: complete surviving lines must still be
  present. A newly arriving message may scroll the existing stack upwards.

### The Android app: emulator and device

The Android app (`android/`) is the same web build in Android's WebView, through Capacitor,
like the iOS app, on phones and tablets; on a TV it is the native host, as on Apple TV. The browser suites cover the game; what is the shell's own — the system
Back, the display cutout, the orientation lock, audio in the background, the launch screen,
haptics — has to be checked on an emulator or a device.

    npm run run:android                         # build web + apk, install, launch
    npm run run:android -- --skip-web           # apk only, when the synced assets are current
    npm run run:android -- --avd <name>         # boot that emulator if nothing is attached

`tools/run-android.mjs` builds a debug apk (the SDK's debug key: no keystore, no Play
account), installs it over the previous one keeping the app's data, and launches it. It
needs a JDK 21 and the Android SDK; its header says where it looks and how to make an
emulator. A phone (`pixel_9`) and a tablet (`pixel_tablet`) AVD on the
`android-36;google_apis;arm64-v8a` image cover both layouts.

A debug apk carries all of the game's data itself. A release bundle (`npm run release:play`)
moves `public/data`, `public/enhanced` and `public/enhanced-ai` into an install-time asset pack
(`android/gameassets/build.gradle` says why), so to try a bundle the way Play installs it — base
and pack as split APKs — use bundletool (`brew install bundletool`):

    bundletool build-apks --bundle=android/app/build/outputs/bundle/mobileRelease/app-mobile-release.aab \
      --output=/tmp/ff4e.apks --ks=<upload keystore> --ks-key-alias=upload --ks-pass=pass:<password>
    bundletool install-apks --apks=/tmp/ff4e.apks      # `adb shell pm path` then lists split_gameassets.apk

The WebView is debuggable in a debug build, so the page can be driven like a probe:
`adb forward tcp:9333 localabstract:webview_devtools_remote_$(adb shell pidof
io.github.ff4e.fishfillets4ever)`, then the page target in `http://127.0.0.1:9333/json`
takes `Runtime.evaluate` over its websocket — `window.__ff` included. (Playwright's
`connectOverCDP` refuses a WebView: it has no browser contexts to manage.) Console lines
are `adb logcat -s Capacitor/Console`.

What to check by hand after a change that could touch it:

- **Back** (`src/app/systemBack.ts`): from a room it goes to the map, during a movie it
  skips, on an open record panel, Options, credits or help it closes them, and on the bare
  map it puts the app in the background; coming back finds the game as it was.
- **audio in the background** (`src/app/backgroundAudio.ts`): Home with the music playing
  must silence it — `adb shell dumpsys audio | grep AudioPlaybackConfiguration` should list
  no `started` stream for the app's pid — and coming back resumes it where it was.
- **the cutout** (`MainActivity.java`): the touch bar and corner buttons clear the
  camera cutout in both landscapes and in portrait, entering a room directly.
- **Android TV** (`npm run run:android -- --tv`: the `tv` flavor, the native host —
  native/README.md, "Android TV"; the phone app is the `mobile` flavor): the remote's d-pad, centre, Back and Play/Pause on the splash, in a movie, on the map,
  in a room and in the top bar; Back at the map's root goes Home and the game is where it was
  on return, sound included. The emulator's own GPU is the weak link — the README says which
  images get how far — so a TV is the real test. The host's smokes run on a device too, with
  the launch intent's `args` (same section).
- **orientation**: the start screen and the map turn a phone held upright to landscape,
  and either landscape is accepted (the lock is widened to `USER_LANDSCAPE`). On Android 16
  and later a tablet ignores an app's orientation request entirely; that is the system.
