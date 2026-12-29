# Map of the source

Navigation maps for the two dense directories, plus the top-level layout. Their whole value is that
you can trust them enough to open one file instead of reading a directory, so
[`CONTRIBUTING.md`](CONTRIBUTING.md) makes keeping them honest a rule and
`test/readme-map.test.ts` makes it a failing test: nothing listed that is gone, nothing present that
is unlisted.

The two directory tables are moved out of `README.md` unedited; the layout above was rewritten,
because the version in the README had drifted (see the commit that moved it).

## Layout

Where things are, one line per directory. The two dense ones have their own tables below; the
others are small enough to read.

- **`src/app/`** — the app shell: everything between the browser and the game — boot, the frame
  loop, every screen, all input. 44 modules, **[mapped below](#map-of-srcapp)**. `main.ts` is the
  composition root and no longer the place to start.
- **`src/render/`** — the renderer, along two axes at once (art tier × backend).
  **[Mapped below](#map-of-srcrender)**.
- **`src/core/`** — the game itself, as pure logic with no browser in it: `room.ts` (push physics,
  gravity, pathfinding — the port of `posun_objekt`/`padani`/`najdi_smer`), `stepEngine.ts` (one
  step, shared by the app and the solvability net), `script.ts` (the room-script runtime),
  `record.ts`, `tetris.ts`, `chatter.ts`, `deathlines.ts`.
- **`src/data/`** — the original file formats, ported reader by reader: `binReader.ts` (a
  little-endian sequential reader modelling Pascal `blockread`), `ffr.ts` (rooms — a faithful port
  of `TRoom.Init`, incl. `ReadBitMap`/`ReadBitMapExtra`), `fft.ts` (subtitles), `ffp.ts` (the
  panel), `bmp.ts`, `winPalette.ts`, `world.ts`, and `roomTable.ts` — the 72-room `Desc[]` table,
  generated from `zaklad.pas`.
- **`src/rooms/`** — 74 independent room scripts, one file per room. Large in total; a change
  touches one file.
- **`src/audio/`**, **`src/intro/`** — sound packages and playback; the intro and briefcase
  cutscene players. In `src/audio/`, `audio.ts` is the sound POLICY (packages, priorities,
  `playing()`/`talking()`, music) and talks only to an `AudioBackend` (`audioBackend.ts`);
  `webAudioBackend.ts` is the browser's, including the iOS interruption repair.
- **`src/platform/`** — the two things that talk to the outside world: `feedback.ts` (what a
  player's report may contain, and the three links out — pure), `stats.ts` and
  `analytics.ts` (page and room visits, sent to the Worker in `stats/`) and `webAnalytics.ts`
  (Cloudflare Web Analytics); the last three in the website build only.
  `desktopHost.ts` is the desktop shell's bridge (`window.ff4eDesktop`), as the game sees it.
- **`tools/`** — the CLIs and harnesses. `dump-ffr.ts` / `render-room.ts` are the M0/M1
  verification CLIs; `gen-room-table.py` regenerates `roomTable.ts` from the original Pascal;
  `dev-server.mjs` and `preview-server.mjs` are the free-port dev and build servers;
  `link-node-modules.mjs` shares one `node_modules` between worktrees (opt-in, lockfile-checked);
  `strip-unused.mjs` deletes the imports a file no longer uses; `region-graph.mjs` measures which
  `//#region`s of `main.ts` reference which; `capture-digest.mjs` is the byte-exact behavioural
  fingerprint, comparable across git revisions — read its header for what it does and does not
  cover; `mutate-*.mjs` are the mutation harnesses ([`TESTING.md`](TESTING.md)).
  The **layout lab** is a group of its own: `layout-lab.html` draws the game's layout at any
  viewport with rooms as coloured rectangles and the numbers beside the picture,
  `layoutPlaced.ts` is `src/app/layout.ts` plus the placement the stylesheet does,
  `layoutModel.ts` is the request/result vocabulary they share, `sweep-layout.mjs` runs six
  layout properties over millions of (room, viewport) pairs, and `verify-layout-lab.mjs` pins
  the placement against a real browser. **Probably outdated for touch mode (2026-09-29):**
  it still models the touch bar as a reserve on `.stage`, while the tablet buttons now float
  over a centred, full-viewport room (`src/app/touchBarEdge.ts`). Not in any gate, so update
  it before trusting its touch numbers. `measure-touchbar-edge.mjs` has the same problem.
- **`test/`** — the unit and integration suites; **`test/ui/`** the browser probes. See
  [`TESTING.md`](TESTING.md).
- **`desktop/`** — the Windows and macOS app: an Electron shell around the built site, in two
  windows like the original (the room and its control panel). Its own package, so the web build
  and CI never download Electron. See [`desktop/README.md`](desktop/README.md).
- **`native/`** — **experimental, not shipped**: a browser-free host spike (QuickJS-ng + SDL3 GPU)
  that runs the AI tier from `src/` natively — rooms, their subtitles, the world map, the intro
  movies, the credits and KUFRIK's story — on macOS and Apple TV, aimed at consoles too. Nothing in `src/` imports it. See
  [`native/README.md`](native/README.md): the subtitles are `native/js/subtitleLayout.ts` (where
  the glyphs go, restating `subtitleDom.ts`'s desktop layout), `subtitleDraw.ts` (FreeType
  glyphs, `native/host/text.c`, through `Surface2D.fillMask`) and `roomSubtitles.ts` (the game's
  per-frame layer); how big a room is shown, at most 45 px a cell per 1080 lines, is
  `native/js/roomFit.ts` (checked by `roomFitSmoke.ts`); the movies are `native/js/introScreen.ts` (`intro.ts`'s player and
  `mapNav.ts`'s intro flow, restated, with the start splash) over `movie.ts` and
  `native/host/movie.c` (the player; the platform decoder behind `movie.h`, AVFoundation in
  `movie_apple.m`); the credits are `native/js/creditsScreen.ts` (`creditsAi.ts`'s roll as one
  flipped quad); KUFRIK's briefcase story is `src/app/cutscenePlay.ts`, imported as it is, drawn
  by `native/js/cutsceneScreen.ts` (`drawCutscene`'s `ai` path), with the tutorial's Save/Load
  cue as a legend pulse (`tutorialHint.ts`) and its gate `kufrikSmoke.ts`. The TV menus:
  `uiInput.ts` routes the keyboard, pad and remote for every screen (the remote's swipes made
  by `remoteSwipe.ts` from the thumb's travel, and held in a room as the fish's move), `menus.ts`
  is the top bar / confirm / Options / Help state, `focusSound.ts` the tick a moving focus plays
  (synthesised; the mixer's cue slot), `optionsModel.ts` persists and applies the options,
  `grade.ts` is the web's AI-tier colour grade, applied as the picture is presented (gated by
  `gradeSmoke.ts`); `uiLayer.ts` draws the window-sized UI layer, and rehearses the menus before they open
  (`uiCost.ts` times and budgets that) and slides the top bar in and out (`barSlide.ts`) — `menuPaint.ts`, `optionsPaint.ts` (the original
  Options face), `helpPaint.ts` (the help typeset from `helpText.ts`), `legend.ts` — through
  `uiDraw.ts` (which also has the intro splash's shape and text helpers), in the web touch UI's
  room-toned paint (`uiPalette.ts`, `uiGlass.ts`, `rusticIcons.ts`) and the UI's language
  (`uiStrings.ts`), and `menuSmoke.ts` gates them with `native/ui-layout.snap.json` (and
  `uiAssetSmoke.ts` checks the icons and the strings' glyphs, `barSlideSmoke.ts` the slide). The store: `shims.ts` is
  `localStorage` over the host's file; on tvOS it is `tvStore.ts` instead — NSUserDefaults
  within `storeBudget.ts`'s budget (save slots' undo histories yield), the whole store in a
  purgeable cache file, progress merged across devices in iCloud by `progressSync.ts` — over
  `native/host/store.c` (`store_apple.m`; files with `--tv-store` on a Mac), gated by
  `storeSmoke.ts`. The menus keep inside a TV's
  title-safe area (`safeArea.ts`); the legend hugs the screen's edge. `inputOverlay.ts` is the
  hidden on-screen input log. The Apple TV app is the same host built for tvOS
  (native/README.md, "Apple TV"): `native/tvos/` holds its Info.plist, entitlements, asset
  catalog (the gold emblem over the sea, `make-art.mjs`), the asset subset it ships
  (`stage.mjs`, checked against what the smokes read) and its build (`build.mjs`, CMake's Xcode
  generator); `native/host/platform_tvos.m` is the remote's absolute d-pad, its Menu/Back handler and the
  device log; the release lane is
  `tools/release-testflight-tvos.mjs` (sharing `tools/testflight-lib.mjs` with the iOS one).
  `startupProbe.ts` checks the store, the assets and the sound without a GPU.

### Map of `src/app/`

The app shell: everything between the browser and the game. It used to be one file — `main.ts`
was 5 897 lines and ~64 k tokens, and this section held a table of its line ranges, because
that was the only way to open a part of it without reading the whole. That table is gone: the
file is 44, and you find code by name now.

`main.ts` is still the biggest thing here, and it is deliberately what is left over — the
composition root. It declares the state that has no better owner yet, wires each module its
handful of names at boot, and holds the two input routers (keyboard and pointer), which touch
almost every subsystem and so cost more to move than they save. It is a top-level-`await`
module and the ordering is load-bearing: `migrateSaves()` must precede any `ff.*` read, and
the boot sequence must precede everything that depends on it. **An imported module is
evaluated before any statement of its importer** — which is why every module here keeps
module scope inert and does its real work in an `initX()` that `main.ts` calls at the point
the code used to run.

`//#region` markers still divide `main.ts`, and `node tools/region-graph.mjs` still measures
what depends on what. What is gone is the promise to keep a line-number table honest.

Sizes are characters / 4, the same rough token meter the `src/render/` map below uses.

| File | tok | What it owns |
| --- | --- | --- |
| **Composition and state** | | |
| `main.ts` | 19.1 k | The composition root: the leftover state, the boot-time wiring of every module below, and the keyboard and pointer routers. |
| `boot.ts` | 2.5 k | The boot sequence in load order — fonts, panel and map graphics, sound packages, room 7, first frame. |
| `deviceGate.ts` | 1.4 k | What kind of device this is — desktop, phone or tablet — from the pointer and the screen's short side. Read by touch mode. |
| `touchMode.ts` | 0.9 k | Whether the game is being played by touch, and the dev override that lets a desktop pretend it is. |
| `phoneControls.ts` | | Phone-only corner controls and the Load/Save/Options/Restart overflow. |
| `phoneZoom.ts` | | Continuous per-room zoom, temporary two-finger inspection, spring-damped fish-follow and bounded render-resolution buckets. |
| `phoneViewport.ts` | | Phone camera transforms, viewport-relative gesture coordinates and active-fish following. |
| `phoneGlCrop.ts` | | Which window of a zoomed room #screen-gl presents, snapped to the full present's pixels, and the part of the `ai` tier's ×S composite that window reads. |
| `phoneUndoFocus.ts` | | Choose the available fish whose move was undone, without mistaking replay consequences for moves. |
| `activeFishIndicator.ts` | | Shared phone/tablet fish-switch button showing the engine selection; hidden outside live play. |
| `buttonHaptics.ts` | | Which presses tick on the native iPhone: one delegated listener for every HTML button; the canvas map buttons call `hapticTap` from `main.ts`. |
| `backgroundAudio.ts` | | Android only: holds the help overlay's audio pause while the app is in the background, since a WebView's Web Audio plays on after Home. |
| `systemBack.ts` | | Android's system Back as Escape through the keyboard router, except at the map's root and before boot, where it leaves the app. |
| `phoneSubtitleLayout.ts` | | Fixed-size phone captions: message-level word wrapping, portrait's messages as boxes in the shape of the space around the corner buttons, stacked as they arrive, and arrival-only compositor scrolling. |
| `subtitleBelow.ts` | | Rows that stand under the room instead of on its wall, where the window has space: how many fit, which ones, and that none lies across the room's edge — a phone's screen-fixed captions included. Pure, and shared with the native host. |
| `tabletSubtitleLayout.ts` | | Captions on the game's bottom edge (tablets, and the `ai` tier everywhere but phones): alignment, rows placed at rest, upward-only waves; and tablet width clearance where Undo overlaps the game. |
| `touchPinch.ts` | | Continuous two-finger scale/centroid samples and gameplay suppression until all fingers lift. |
| `dom.ts` | 1.3 k | The element handles and their 2D contexts. |
| `helpDom.ts` | 2.4 k | The control-help pages (`Help.pas`) as a document: builds `src/data/helpText.ts` into DOM over #screen and scales it to the stage box. |
| `gameState.ts` | 2.6 k | The live room and how it is currently being played. Live bindings plus setters, because of the 1 237 references only 74 are writes. |
| `screenState.ts` | 1.9 k | Which screen is showing, and everything layered over it. A mutable bag — the reads are many and the shape is flat. |
| `stageState.ts` | 0.8 k | The subtitle font in use and whether it loaded, plus `booted`. |
| `persist.ts` | 2.5 k | Everything kept in localStorage: solved, cheated, scores, saves, and the migration. |
| `saveMigration.ts` | 0.6 k | Compacts legacy script banks and undo pools without discarding failed save slots. |
| `storeReview.ts` | | Native App Store review opportunities after 4/12/30 first solves; waits for a quiet map break and persists attempts, not ratings. |
| **The frame** | | |
| `frameClock.ts` | 1.6 k | When the next frame happens, and at what rate. |
| `paintClock.ts` | 0.4 k | The paint-rate cap, kept pure so it can be tested against synthetic refresh trains. |
| `framePacing.ts` | 5.7 k | Whether the next frame must be painted at all, and the perf HUD's counters. |
| `renderLoop.ts` | 3.7 k | The rAF callback: which screen paints, how many logic steps run, when to sleep. |
| `framePainter.ts` | 3.5 k | One room frame, all three art tiers, both backends. |
| `fishFrame.ts` | 0.9 k | Which sprite frame each fish shows this tick (`KresliRybu`): body and head, from the live room and engine. DOM-free at any import depth, so a host without a browser can import it. |
| `logicTick.ts` | 3.0 k | One 80 ms game step: script, engine, dialogue, death, screensaver. |
| **Playing a room** | | |
| `movement.ts` | 2.6 k | The held-key state machine, and replaying a saved record back into a room. |
| `undo.ts` | 1.7 k | Take back one move (`-` / the bar's Undo), by rebuilding the room from a shorter record — why a dead fish does not block it, and how a save carries the history. |
| `undoButton.ts` | | Phone/tablet Undo hold-repeat: preserves taps across death auto-restarts, cancels on pointer/lifecycle changes, and dispatches through the existing panel action. |
| `roomGates.ts` | 0.5 k | May the room accept a command at all — `idle`, `atRest`, `fishBusy`. |
| `roomLoad.ts` | 4.2 k | Fetching a room, arming its voices, starting its music — and the order that keeps audio behind art. Owns the two post-art entry holds and their composition, `roomEntryHeld()`. |
| `entryArt.ts` | 0.5 k | The art an entry's sound waits behind, re-aimed when the graphics tier changes mid-load. |
| `roomPreload.ts` | 2.4 k | What a room's PLAY can demand beyond its art and sound — KUFRIK's briefcase cutscene, the leg story page — fetched on entering it, and held for. Plus the unheld `niceToHave` warm of ZAVER, which is the rule's one deliberate exception. |
| `roomLaunch.ts` | 4.0 k | The room-entry parchment and the launch it belongs to. |
| `keyTables.ts` | 0.6 k | Which key moves which fish, which key swaps them (Space, or a bare Tab outside a focused control), the minigame's key map, which panel region each touch button sends, and two constants the room scripts read. |
| **Screens** | | |
| `mapNav.ts` | 4.6 k | On and off the world map; the leg story pages, the first-run intro and the credits roll. |
| `mapDraw.ts` | 3.5 k | Drawing the world map: deciding what is on it (panel, plaque, launch, the repaint signature), the faithful 640×480 composite, and the plaque loaders. The `ai` frame itself is painted by `render/mapPaintAi.ts`. |
| `mapCorners.ts` | 0.2 k | Which map corners are buttons here: Exit only in the desktop app, which can quit. |
| `mapInfoZoom.ts` | 0.2 k | Whether the record panel is enlarged (only on a phone), and the zoom-aware button hit test the pointer routers use. The enlarged drawing is `render/zoomedInfoPanel.ts`. |
| `panel.ts` | 2.9 k | The side panel the game is actually played through, plus the options sub-panel and help. Hidden during touch gameplay; phones and tablets reuse its Options face in the touch overlay. |
| `panelToggle.ts` | | The corner toggle that hides the control panel beside the room (the browser, and the desktop app in full screen or docked) and brings it back, with a 260 ms slide laid out per frame (`mixLayouts`); the room then takes the panel's width. Styled by `src/styles/panelToggle.css`. |
| `panelWindow.ts` | | The desktop app's two windows: moves the panel column into a `window.open` window of its own while a room is up (and back for every other screen), hands that window's keys to the keyboard router, and tells the shell when to show it. Closing it hides it until "Show Control Panel" or the next room; docking or full screen puts it back beside the room. |
| `windowFit.ts` | | The desktop room window at the content's shape, as the original sized its room window to each room: tells the shell the room's (or the map's) native size, and has the layout fill the window. Only while the panel is a window of its own. |
| `panelLight.ts` | | Which panel button a keyboard command lights: set by the held move on each rest tick and by Space/F2/F3/Backspace, out at the first rest tick with nothing dispatched (the original's AktualizujPanel). Also the button a tutorial line points out. |
| `touchButtons.ts` | | Shared touch/phone mode transitions, stage relayout and Options cleanup; tablet buttons dispatch through the panel's own `panelAction` table. |
| `nativeMenu.ts` | | Shared touch/native rustic symbols and fixed room accents, enabled by device mode. |
| `touchBarEdge.ts` | 7.2 k | Where the floating tablet buttons go, in either orientation: the usual edge unless the other covers less of the centred room, and moved in to the room's edge rather than left straddling it. |
| `deviceOrientation.ts` | 1.4 k | Native tablet orientation policy: compare landscape and portrait with the existing bar budget. Phones use a separate presentation/free-room policy. |
| `phoneOrientation.ts` | | Native phones lock splash, map, movies and other presentation screens to landscape, unlock visible rooms, and retain the standing policy through room loading. Options/Help inherit their underlying screen. |
| `orientationSync.ts` | 0.8 k | Applies the phone presentation/free-room policy or tablet room-based locks. A no-op in every browser. |
| `safeArea.ts` | 0.5 k | How big the display cutout is, read back from the `--sa-*` custom properties — the one place that knows their names. |
| `touchSwipe.ts` | 1.6 k | Swipe to move: a finger drag on the room is delivered as a held arrow key, so every guard the keyboard has applies unchanged. |
| `dialogueHints.ts` | 1.9 k | Swipe/tap illustration and Save/Load/Undo pulses with a pointing arrow on touch (opening the phone's "..." menu for Save/Load), and the desktop panel's UNDO blinking, triggered by tutorial dialogue, with expiry and screen/demo lifecycle cleanup. Styled by `src/styles/dialogueHints.css`. |
| `roomActionBadge.ts` | 0.7 k | Touch-only "Saved"/"Loaded"/"Restarted" badge in the middle of the room, shown by the player's own action after its gates; styled by `src/styles/roomActions.css`. |
| `roomActionEvent.ts` | 0.2 k | DOM-free hand-off of the player's last Save/Load/Restart to the badge, so `movement.ts` can report one without importing the document. |
| `buttonAvailability.ts` | 0.8 k | Greys (`aria-disabled`) the touch Save, Load and Undo while a press cannot do anything — the panel's own CanSave/save-exists grey, empty undo, playback — but never in the KUFRIK demo. |
| `zoomHint.ts` | | First-entry phone pinch illustrations in rooms 2 and 3; persists each room independently and follows live-play/loading/zoom eligibility. |
| `portraitHint.ts` | | One-time, five-second animated portrait suggestion in VRAK on landscape phones; waits for native unlock and remembers only after 2.4 seconds of landscape display. Icon-only with reduced-motion support, no orientation lock. Styled by `src/styles/portraitHint.css`. |
| `touchOptions.ts` | 2.0 k | The touch Options overlay: lends it the original panel canvas on phones and tablets alike, so presses go through the panel's own `panelAction` regions. |
| `optionsLayout.ts` | | The phone's touch Options face: whole in portrait, cut at row 197 and laid side by side in landscape, with taps mapped back to the original panel and the face scaled to fill the dialog. |
| `cutscene.ts` | 2.9 k | The KUFRIK briefcase story on the page: its frame on `#screen` or the GL canvas, its DOM captions, and the `ai` tier's frame cache. |
| `cutscenePlay.ts` | | What plays the KUFRIK demo: the briefcase story's driver and the help.cap showmode's — start, one step per tick, skip, end. DOM-free (the native host runs it as it is; the frame cache is handed in). |
| `cutsceneClose.ts` | | The briefcase demo's Skip button: the pointer way to skip it (a click on the room no longer does), shown only while the demo plays. |
| `solveMode.ts` | 2.2 k | Dev-only `solvemode`: the room plays itself from its own recorded solution through the real loop, speaking and recording normally, and aborts loudly on death / a blocked move / moves exhausted / a stall. |
| `replayMode.ts` | 2.4 k | The map's "Replay" of a stored best solution: one move per settled tick (run undrawn, with the held-key speed-up carried, so it moves as smoothly as the KUFRIK demo), a `busy`-dropped move retried, and KUFRIK's story and tutorial demonstration never started (their moves are already in the record). |
| `intro.ts` | 1.2 k | Intro-movie playback. Its player is restated, pinned, by the native host (`native/js/introScreen.ts`). |
| `introOverlay.ts` | 1.2 k | The logo and intro movies, plus `aiSubScale` (how much smaller the `ai` tier draws its subtitles). |
| `loadingUi.ts` | 2.3 k | The loading overlay, the resize handler, and where an asset failure is turned into a surface — the fatal screen, the note or nothing, chosen by the asset's TIER. The screen is generic (its one action is Reload whichever file broke); the asset's name goes to the log. Only absence BY DESIGN still falls back quietly. |
| `loadNote.ts` | 1.2 k | The `shouldHave` tier's surface: a non-blocking note in the `#notes` rail with Try again and Dismiss, for a load the game can continue without but the player would otherwise be misled about. |
| `subtitleDom.ts` | 5.0 k | Subtitles as DOM text, animated by the compositor — the renderer for every tier that does not bake them, one layer each for the room and a cutscene. Its desktop layout is restated, pinned, by the native host (`native/js/subtitleLayout.ts`). |
| `subtitleMeasure.ts` | | What the DOM subtitles measure of their font: baseline, line box and text width, each a forced layout. |
| `subtitleWrap.ts` | | Breaks the `enhanced` and `ai` subtitles for the room they are drawn in, measured in their own face, and re-breaks them when the tier or the size changes under a line. |
| **Art, audio and settings** | | |
| `art.ts` | 5.8 k | Which room's art is loaded, what has been remembered about it, and whether the frame is still holding for it. |
| `enhancedLoad.ts` | 1.1 k | Fetching and decoding one room's enhanced art. A pure function of a room name — it remembers nothing. |
| `glPlumbing.ts` | 4.2 k | The per-tier art sources and the two WebGL compositors. |
| `gpuLossRecovery.ts` | | Detecting that the browser's GPU process was lost, which wipes every decoded image and canvas and leaves the game black, then reloading and putting the player back into their room. |
| `gpuLoss.ts` | | The recovery's pure decisions: what a wiped sentinel looks like, the reload-loop cooldown, and the sessionStorage hand-over. |
| `audioEngine.ts` | 0.3 k | Who owns the `AudioEngine`. |
| `initQuiet.ts` | 1.4 k | On an instant restore (undo), keeps a room's `init` from re-cueing the `carriedSounds` the rebuild left playing. |
| `renderSettings.ts` | 2.0 k | What the game is drawn WITH — the four persisted choices: art tier, backend, idle-FPS saver, developer pane. |
| `aiFilter.ts` | 2.5 k | The AI tier's colour look: three tunable channels written as CSS custom properties, clamped and persisted. |
| `playerSettings.ts` | 1.2 k | The player's options: subtitle and voice language and the three volume buses. |
| `visitLog.ts` | | The room visit in progress — begun and ended by the play clock, ticked by `logicTick` — for the play statistics. |
| `voiceSwitch.ts` | | Changing the voice language mid-game: which language each installed package is in, and reloading the room's and the global packages in the new one. |
| `layout.ts` | 2.9 k | Display layout and scaling. |
| `stageGeometry.ts` | 2.2 k | How big the game is drawn, and the constants the simulation is timed by. |
| `cheats.ts` | 6.2 k | The typed codes, the effects they switch on, and the Tetris minigame. |
| `showmodeHolds.ts` | 1.1 k | Pauses lengthened by hand in the KUFRIK demonstration — its only deviation from the 1998 recording. |
| `undoFinale.ts` | | What follows that recording with English voices: the fish show Undo, then take every move back. DOM-free. |
| **Development** | | |
| `debugHooks.ts` | 18.6 k | `window.__ff`, the debug/test interface the UI probes drive the game through. |
| `devBar.ts` | 1.4 k | The developer bar, and the relayout watchers. |
| `feedback.ts` | 2.9 k | The player feedback affordance and form. |

### Map of `src/render/`

The renderer is 40 files and ~109 k tokens. (`src/rooms` and `src/app` are larger by total size, but those are 72 independent room scripts and the app shell respectively; this is the one dense area.) The split runs along
two axes at once (which **art tier**: classic / enhanced / `ai`; and which **backend**: CPU or WebGL), which
is what makes it hard to guess where something lives. This table is the shortcut.

Start with `roomWalk.ts` and `artSource.ts`: between them they answer "what is drawn, in what order" and
"what colour is it", and almost everything else is an implementation of one side of that.

| File | tok | What it is |
| --- | --- | --- |
| **The two seams everything else hangs off** | | |
| `assetFetch.ts` | 1.4 k | The one door to the network, and what "this asset did not load" MEANS: absent (an answer, cache it) vs failed (no answer, never cache it). `requiredAsset` / `optionalAsset` make the policy an argument at every call site; `test/asset-fetch-discipline.test.ts` fails the build for a bare `fetch(` anywhere else. |
| `enhancedObjects.ts` | 1.1 k | One room's enhanced object sprites, whole-object-or-nothing — the frame list is indexed by animation phase, so a gap is the wrong picture, not a missing one. |
| `zxBands.ts` | 0.9 k | The gspec=42 ZX loading stripes: the band height per frame and the colour per native row. Shared by the faithful and `ai` renderers, because generating the sequence ADVANCES it. |
| `roomWalk.ts` | 2.0 k | ONE traversal deciding what is drawn, in what order, at what coordinates — a port of `TRoom.Priprav`. Replayed by both the faithful and the `ai` renderers, so a rule fixed here is fixed for both. |
| `artSource.ts` | 1.2 k | The pluggable seam deciding *what colour / which pixels*. The only thing that differs between the classic and enhanced looks. |
| **CPU compositing** | | |
| `framebuffer.ts` | 4.7 k | The 8-bit palette-indexed screen and the Delphi blitters (`Kresli`/`KresliRev`/`Kresli2`/`KresliR`). |
| `rgbaScreen.ts` | 3.4 k | The same compositing, but keeping a live RGBA plane beside the index plane — the CPU target for the truecolor tiers. |
| `renderRoom.ts` | 4.2 k | The faithful room renderer: entry points, fish frames, the resting-pose compositor. |
| `indexedRegion.ts` | 0.5 k | Blits a rectangle of indexed art onto a 2D context, nearest-neighbour, at an arbitrary scale — how the briefcase cutscene's `"model": "original"` frames play inside the upscaled scene. |
| `classicArtSource.ts` | 0.4 k | The 256-colour palette look. |
| `enhancedArtSource.ts` | 3.0 k | The FFNG truecolor look. |
| **The `ai` tier** | | |
| `roomAi.ts` | 12.8 k | The hi-res AI room compositor — the largest file here, and the one whose rules the mutation harness pins. |
| `aiTarget.ts` | 7.4 k | The surface `roomAi` paints onto: the canvas-2D target, plus the water wobble and ripple maths. |
| `scratchCanvas.ts` | 0.4 k | Where the off-screen scratch canvases come from: the DOM, unless a host without one (`native/`) injects its own. |
| `worldMapAi.ts` | 1.6 k | The `ai` world map. |
| `panelAi.ts` | 1.7 k | The `ai` control panel. |
| `creditsAi.ts` | 1.8 k | The `ai` end credits (GPU-composited). The native host paints the same roll from its `creditsTranslate` (`native/js/creditsScreen.ts`). |
| **WebGL** | | |
| `glScreen.ts` | 10.9 k | The GPU compositor for classic/enhanced, from palette-INDEX art through an MRT colour+index framebuffer. |
| `glRoomAi.ts` | 8.2 k | The GPU compositor for the `ai` tier, from straight RGBA at ×S. Holds `BG_FS`, the water shader `tools/mutate-gl-room-ai.mjs` mutates. |
| `glCommon.ts` | 1.1 k | The WebGL2 plumbing both of the above share. |
| **Screens and chrome** | | |
| `surface2d.ts` | 1.5 k | `Surface2D`, the 2D drawing interface the screens around the room draw through (today the `ai` world map, its record panel, plaques and parchment, and the native subtitles' glyphs via `fillMask`), cut so each operation is one GPU quad. Plus the injectable factory for its off-screen surfaces. |
| `canvasSurface2d.ts` | 0.8 k | The web's `Surface2D`: each call is the canvas-2D call the screens made before, so the picture is unchanged by construction. `fillMask` (native text) goes through a scratch canvas; nothing on the web calls it. |
| `worldMap.ts` | 2.3 k | The branch map (`UMain.pas PaintBox1Paint`). |
| `mapInfo.ts` | 3.7 k | The map's record info panel (krokoměr), and the geometry + cutout for drawing it enlarged on a phone. |
| `mapPaintAi.ts` | 2.2 k | One frame of the `ai` world map, painted through `Surface2D` from state the caller hands in — map, balls, panel art, plaque, the scaled-up native overlay, a controller's selection ring, the parchment. DOM-free at every depth, so the native host paints the same frame (`test/dom-free.test.ts`). |
| `mapSelection.ts` | 0.9 k | Where a controller's selection can go on the world map (exactly what a click can reach) and where a push moves it — pure geometry, from the Xbox branch (#165). |
| `zoomedInfoPanel.ts` | 1.1 k | The record panel drawn enlarged, lifted off the map it was baked onto, through `Surface2D`. DOM-free, like `mapPaintAi.ts`. |
| `hud.ts` | 2.3 k | The control panel (TOvl): compositing and hit-testing, and the Options face relaid out from its own pixels for the port's VOICES row. |
| `panelUndo.ts` | 1.9 k | The port's UNDO button above SAVE: button copies, MUSIC's U and the rotated N from the OPTIONS corner (×S canvas in `panelAi.ts`; palette ink here, with U sampled down from the AI art). |
| `credits.ts` | 0.8 k | The scrolling end credits. |
| `creditsAsset.ts` | 0.9 k | Loads a credits image (lossless WebP, 19.7x smaller than the BMP) and rebuilds its palette indices, so `credits.ts` stays index-exact and unchanged. Throws on a colour outside the palette rather than mis-indexing it. |
| `subtitleGeom.ts` | 3.8 k | The geometry a vector subtitle line is built from — fit-to-room size (one per message, not per row), wave phase and curve, baseline and amplitude, stroke and bevel, the split that lets the text be scaled from the stage while the room is scaled to fit, and the readable band the font size is held inside. Pure and import-free, so the renderer and the tick logic both measure from it and it is unit-tested. |
| `subtitleBreaks.ts` | | Where a message breaks into rows when it is measured in the vector face: the fewest rows, evened out; or, on a phone in portrait, flowed into the space around the corner buttons. Shared by the browser, the phone layout and the native host. |
| `subtitles.ts` | 3.4 k | Colour mapping, glyph rendering, and the scrolling line. |
| `subtitleChars.ts` | 0.4 k | What a vector font draws for the FFT bytes the bitmap font gives other shapes: `"` is an ellipsis, `` ` `` the closing quote/apostrophe. |
| `font.ts` | 0.9 k | The bitmap font from the original `Chars.dat`/`Chartab.dat`/`Charcol.dat`. |
| `tetrisRender.ts` | 1.3 k | The Tetris minigame's picture. |
| `filmEffects.ts` | 1.1 k | Full-frame effects for the `xsilent` and `xinterlaced` cheats. |
| **Assets in and out** | | |
| `pngDecode.ts` | 1.6 k | PNG decoder for the truecolor art path. |
| `png.ts` | 0.5 k | PNG encoder (used by the verification CLIs, not the game). |
| `enhancedDecode.ts` | 0.2 k | Node-only helper to build `EnhancedArt` from PNG bytes. |
| `loadSlot.ts` | 0.5 k | A FIFO gate for asset fetch+decode, so one room's ~190 requests don't stampede. |

Token counts are rounded and will age; they are here to say *which files are big*, not to be exact. The
file list itself is checked by `test/readme-map.test.ts`, so a new module cannot be added without a row.
