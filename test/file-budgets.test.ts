/**
 * Line budgets for the files that are expensive to change.
 *
 * ── Why ────────────────────────────────────────────────────────────────────────
 * Most work here is done by agents, and an agent re-sends its whole context on every
 * model call. So a large file that is also edited often is not a style problem, it is a
 * recurring bill: before the split, a session read ~87 000 tokens of `main.ts` to change
 * ~90 lines of it, on every call for the rest of the task.
 *
 * Size alone is not the problem — `src/data/roomTable.ts` is generated and nobody opens
 * it. The expensive combination is SIZE x CHURN, and it was concentrated: `main.ts` was
 * touched by 32 of the last 60 commits.
 *
 * ── What this test is for, and what it is not ──────────────────────────────────
 * It is not a limit on how much code may exist. It is a place where growth has to be
 * argued rather than accreted. `main.ts` reached 7 798 lines without anyone ever
 * deciding it should — every individual step was a reasonable "this is related, put it
 * here". This turns the next such step into a sentence someone has to write down.
 *
 * So: if your change genuinely belongs in one of these files, raise its budget in the
 * same PR and say why in the description. That is a normal outcome, not a defeat. What
 * is not normal is the budget drifting up unremarked, one commit at a time.
 *
 * Budgets ratchet DOWN only. When a file shrinks well below its budget, lower it — the
 * test says by how much, so this needs no judgement.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { sep } from 'node:path';

/**
 * Hot files and their ceilings, in lines.
 *
 * Set from the real counts at the time of writing plus a small working margin, so an
 * ordinary change does not trip the test and a structural one does. Only files that are
 * both large AND frequently edited are listed: a budget on a file nobody touches would
 * be noise, and noise is how a guard gets ignored.
 */
const BUDGETS: ReadonlyArray<readonly [path: string, maxLines: number]> = [
  // 5 804 today. The split took it from 7 798; it is still the largest file here and the
  // most-edited, so it is the one that matters most.
  //
  // Raised 5 800 -> 5 900 for the room-launch parchment. The launch's own state machine,
  // its art and its blitting live in `src/app/roomLaunch.ts` (303 lines) exactly so they
  // do not land here — a later change to the parchment reads that file, not this one.
  // What stayed is integration that cannot move without moving its host with it:
  // drawMap()'s unlit/plaque/parchment frame, loop()'s dispatch of the launch, the three
  // input guards, the enterRoom/startRoom split, and the new module's wiring block
  // (~48 lines of the ~171).
  //
  // Raised 2 220 -> 2 228 for the touch buttons, and this is the whole of what they cost
  // here: one import and a seven-line wiring block handing `touchButtons.ts` a single
  // name, `panelAction`. Nothing about the bar — which regions the five buttons send,
  // when it is up, how it reserves its space — is in this file. That one name is also
  // the point: the touch buttons dispatch through the SAME table as the mouse rather
  // than calling saveGame()/showMap() themselves, so the alternative to these seven
  // lines was not fewer lines, it was a second copy of what a panel press means.
  //
  // Raised 2 228 -> 2 233 for the touch Options, and it is the same seven lines plus
  // two: one import, and a second `init*` call against the SAME host object, which is
  // why the wiring block became a named const rather than a second literal. The touch
  // Options needs exactly the name the buttons already needed — `panelAction` — because
  // its sliders dispatch through regions 17-19 like everything else.
  //
  // 2 233 -> 2 235 for the touch gestures, which is an import and a bare
  // `initTouchSwipe()`. That one takes no host at all: a swipe is delivered as a
  // synthetic arrow keydown, so it reaches the router that already lives here rather
  // than needing a name handed out of it. Nothing about either screen is in this file.
  //
  // 2 235 -> 2 250 for undo, and every one of those lines is a thing this file already
  // is. The `-` binding is a case in the keyboard router; region 24 is a case in
  // `panelAction`'s dispatch table; the history clear is one line in `buildRoom`; and the
  // save slot gains a field, in the save/load pair that has always lived here. Undo
  // ITSELF is two new modules (`src/core/undoStack.ts`, `src/app/undo.ts`) and nothing of
  // it is in this file — main.ts cannot say what an undo is, only which key asks for one.
  // 2 250 -> 2 254 for the AI tier's colour filter, and this is the whole of what it
  // costs here: one import and one `initAiFilter()` call under the comment explaining its
  // ordering. The filter itself — the three tunable channels, the clamp that stops a
  // persisted value blanking the screen, the storage and the DOM writes — is
  // `src/app/aiFilter.ts`, and the dev-bar sliders that drive it are in `devBar.ts`.
  // What could not move is the ordering: the call has to sit after `initRenderSettings()`
  // (which puts `data-graphics` on the document) and after the save store is open, and
  // boot order is the one thing this file is for.
  // 2 254 -> 2 256 for tutorial hints: one import and one scriptTalk notification,
  // after its silent-replay guard. The illustration and lifecycle live in dialogueHints.ts.
  //
  // 2 256 -> 2 267 for the KUFRIK demonstration's panel guard, and it is one line of code
  // plus ten of reasoning. The line belongs in `panelAction` and nowhere else: that table
  // IS what a panel press means, and gating it there covers the touch bar as well as the
  // mouse, where a guard in the panel's own mousedown would have covered one of the two
  // and invited a second copy. What the comment records is why the range stops at 13 —
  // regions 14 and 15 END the demonstration, so blocking them would have taken away the
  // panel's only way out of a 1 605-action recording. That is the part that is expensive
  // to rediscover, and it is a sentence about this file's dispatch table, not about the
  // demo, which is `cutscene.ts`.
  //
  // 2 267 -> 2 268 for the briefcase demo's ✕: one import and one boot-time arming call,
  // less the mousedown's skip (a click on the room no longer ends the demo). The button,
  // its visibility and its reasoning live in `cutsceneClose.ts`.
  //
  // 2 268 -> 2 275 for a haptic tick on the world map's buttons: one import, five calls
  // and a named corner in `clickMapAt`. The HTML buttons tick from one listener in `buttonHaptics.ts`, but the
  // map's corners, room nodes and record-panel icons are pixels, and only this hit-test
  // knows a press landed on one — or that it was inert (Exit, Replay with no record) and
  // must stay silent. Moving the test out would mean a second copy of the hit-test.
  //
  // 2 275 -> 2 278 for one getter on boot's host: `enterRoom`, which a GPU-loss recovery
  // reload needs in order to put the player back into their room (gpuLossRecovery.ts).
  // Room entry lives here and nowhere else; the recovery itself is in its own modules.
  // 2 278 -> 2 281: review import, first-solve notification and rebuild cancellation;
  // review policy lives in storeReview.ts.
  // 2 281 -> 2 285: buildRoom takes the room's carried sounds on an instant restore and
  // keeps them through its KillSnd and its `init`, and keeps the subtitles of the lines
  // that carry on; the policy is in initQuiet.ts and the rooms' own `carriedSounds` /
  // `restorePresentation`.
  // 2 285 -> 2 283: the map's "Replay" moved to `replayMode.ts`. One import line came in,
  // and the cutscene host's `showMap` — which only that driver used — went out.
  // 2 283 -> 2 287: the touch "Saved"/"Loaded" badge. One import and a report at each of
  // the three points a save or load has actually happened — only `saveGame`'s two writes and `loadGame` know
  // that, after their own gates. The badge itself is roomActionBadge.ts.
  // 2 287 -> 2 289: the keyboard lights the panel button of the command it sends (Space,
  // F2, F3, Backspace), as the original's dispatcher does for any input. One import, and
  // `swapActive` saying whether it swapped; only the keyboard router knows which key ran
  // which action past its gate. The light itself is panelLight.ts.
  // 2 289 -> 2 290: Tab swaps the fish too, and a blocked swap (replay, demo, load
  // fast-forward) must still keep focus on the game; only the keyboard router knows the
  // gates. The key test itself is `isSwapKey` in keyTables.ts.
  // 2 290 -> 2 217: `fishFrameFor` and `headFor` moved to `fishFrame.ts`, DOM-free so a
  // host without a browser can import the frame selection instead of restating it.
  // 2 217 -> 2 223: the Options face's VOICES row dispatches through `panelAction` like every
  // other panel region (25, 26), and `switchVoices` reaches the room loader, so it is handed to
  // playerSettings.ts as a host name. The switch itself is voiceSwitch.ts.
  // 2 223 -> 2 224: buildRoom hands the Script `hasLine`, next to `voicesReady`: whether the
  // loaded voices have a line the 1998 game does not (data/addedLines.ts).
  ['src/app/main.ts', 2224],
  // 544. The KUFRIK demo, the cutscene movies and the recorded-solution replay — one
  // machine (a CapAction queue driven per logic tick) plus the AI-tier frame cache it
  // needs. It is over the 520 tripwire on arrival rather than by growth: it left
  // `main.ts` whole because splitting the demo from the movies would have split the
  // queue that drives both. Worth revisiting if the AI frame cache grows.
  //
  // Went 560 -> 566 while the captions carried both painters, then 566 -> 540 when the
  // canvas overlay was deleted and `updateCutsceneCaptions` lost its canvas branch and
  // the signature/gate bookkeeping with it. That was the ratchet the 566 entry promised.
  //
  // 540 -> 545 for the dev solution replay. This file owns the teardown of every automated
  // playback mode, so the three points where one takes the room over — `endShowmode`, the
  // KUFRIK demonstration starting, and the briefcase cutscene starting — are where the
  // fourth mode has to be torn down too. One line each plus the import; review found live
  // hangs at two of the three, so they are not optional. The explanation lives in
  // `solveMode.ts`, not here, which is why it is a handful of lines and not thirty.
  //
  // 545 -> 560 for SHOWMODE_HOLDS (the KUFRIK demonstration's hand-lengthened pauses).
  // The table and its whole rationale live in `showmodeHolds.ts`; what is left here is the
  // hold counter itself, which has to sit in `advanceShowmode` because that is the one
  // place the recorded stream is consumed. There is no cheaper home for it.
  //
  // 560 -> 572 for the per-frame `"model": "original"` choice, which needed the AI branch
  // to stop being "draw the upscale" and become "draw the base, then whichever source
  // this frame wants". The blit that does the second half is NOT here — it went to
  // `src/render/indexedRegion.ts`, because it is mechanism and the rest of this file is
  // the cutscene machine. What is left is the decision and its reasoning, which has to
  // sit at the branch it explains.
  //
  // 572 -> 600 for the demonstration becoming SYNCHRONOUS. help.cap and the briefcase
  // story are fetched on entering KUFRIK now (`roomPreload.ts`), so `startShowmode` starts
  // from the recording in hand and both loaders left this file — but the two async paths
  // stay as backstops for `__ff.startCutscene()`/`forceShowmode()`, which can be fired
  // from any room, and each needs the sentence saying it is no longer the path.
  //
  // 600 -> 570: the map's "Replay" left for `replayMode.ts`. It was never a cutscene — the
  // KUFRIK demo and showmode next door ARE `DalsiPrikaz` and share the keyboard's tick
  // cadence, and a replay is the original's `loadmode` and does not. Sitting in this file
  // is how it inherited the wrong one and broke WIN #68 and GRAL #64.
  //
  // 570 -> 260: the two drivers (the story's and showmode's) left for `cutscenePlay.ts`,
  // which touches no page, so the native host can run them as they are. What stays is the
  // page's: the frame, the DOM captions and the AI frame cache.
  // 260 -> 261: `drawCutscene` asks `subtitleWrap.ts` to re-break a caption whose tier or
  // size changed under it; how a caption is broken is that module's.
  ['src/app/cutscene.ts', 261],
  // 1 549. The `window.__ff` surface. Grows naturally as probes need new hooks, which is
  // fine — but it is worth noticing when it does. 1 620 -> 1 644 for three of them that
  // review asked for: `blockedMoves` (so the probe can see a key that REACHED the engine
  // and was refused, which changes neither the record nor the move index), `roomSolution`
  // (so it can compare what was recorded against what was given, character for character,
  // rather than counting) and `solveSetSpeed`. Came DOWN from 1 700 when the canvas
  // subtitle overlay went and took `subPaints`, `setSubsGate`, `subsPaintAt`, `benchSubs`
  // and the renderer-preference hooks with it.
  // 1 620 -> 1 644 for the dev solution replay's hooks: `solveRoom`/`solveStatus`/
  // `solveCancel`/`solveSetSpeed`, plus `blockedMoves` (so a probe can see a key that
  // REACHED the engine and was refused, which changes neither the record nor the move
  // index) and `roomSolution` (so it can compare what was recorded against what was given,
  // character for character, rather than by counting). Both of the latter were asked for in
  // review, to replace assertions that were weaker than the claims beside them.
  // 1 644 -> 1 646 for one line: the `fitMode` setter now calls `relayout()`. The stage
  // box's width ceiling became per-mode (`stageBoxCeiling`, app/layout.ts), so a mode
  // change that only repainted would leave the box at the previous mode's width — and
  // this hook is how every probe changes the mode, so without it they would all measure a
  // stale box. It mirrors what the dev bar's own handler does; the alternative was routing
  // it through the host, which costs more lines here and widens the hook surface.
  // 1 646 -> 1 653 for the three hooks that make a failed room entry observable:
  // `fatalShown` and `fatalText` — two rather than one because the screen's WORDING is the
  // thing under test, picked from the absent/failed taxonomy, and a probe that only asked
  // whether it was up would pass just as happily on the sentence that blames the player's
  // connection for a 404 — plus `roomAudioPending`, the third hold a room entry can be
  // waiting on, which a probe otherwise cannot tell from the art hold.
  // Three lines for speakLine: exercises the real dialogue path in browser probes
  // without waiting through the whole tutorial. lastLine's existing shape is unchanged.
  // Two lines wire the native-menu preview hook to its separate controller, allowing
  // production-bundle UI probes without pretending a browser is a Capacitor host.
  // Two more lines give the active-fish controller the same explicit preview seam.
  // Four for the GPU-loss recovery: `gpuLossArmed` and `simulateGpuLoss`, which wipes the
  // sentinel as a lost GPU process does, since no probe can kill the real one.
  // One for `setRoompole`: the load probe writes a slot after the save was taken, which is
  // the only way to tell the live `roompole` an F3 keeps from the one in the save.
  // One for `queueLine`: a probe queues a line, crushes a fish and checks the death's
  // Zrus_dialogy dropped it — speakLine plays at once, so it cannot reach the queue.
  // Four for `aiClipParity` (two of them imports): a zoomed `ai` frame composites only the
  // window its cropped present reads, and a wrong window still presents "successfully"
  // with stale pixels at its edge. Only a clipped-vs-full comparison can see that.
  // Four for `voiceMode`, `voicesSwitched` and `lineSeconds` (one an import): the VOICES row
  // reloads packages asynchronously, and a probe has to wait for that before it can check
  // which language is in, which a line's length tells.
  ['src/app/debugHooks.ts', 1672],
  // 638. The typed cheat codes, the sprite/film effects and the Tetris minigame. Added
  // when the tripwire below first ran and found it unwatched: it is the one file in
  // `src/app/` that had grown past the threshold without anybody noticing, which is
  // precisely the gap the tripwire exists to close. Low churn today (1 of the last 200
  // commits), so this is a ceiling rather than a concern.
  ['src/app/cheats.ts', 706],
  // 564. Which room's art is loaded, what has been REMEMBERED about it, and whether the
  // frame is still holding for it. Budgeted on arrival rather than after growth: it
  // crossed the 520 tripwire taking on the absent/failed distinction, and two pieces
  // were split off in the same series rather than landing here — the fetching and
  // decoding (`enhancedLoad.ts`) and the player-facing screen (`artFailure.ts`). What is
  // left is the state, which is the part that genuinely cannot be split: the caches, the
  // in-flight maps and the two hold predicates are one another's invariants.
  // 620 -> 660 for the three recovery paths a review found missing: a non-transient
  // failure must be filed as an absence rather than rethrown past the release (it hung
  // the room for ever), the `classic` tier's warm-cache prefetch must not raise a modal
  // over a game that needs none of that art, and the map screen must not appear over a
  // room the player has since walked into. Each is a guard plus the comment saying why.
  //
  // 660 -> 672 for the two branches the all-or-nothing rule needs. An answer that is not
  // the asset (a manifest-listed sprite that 404s, a manifest served as garbage) is
  // neither an absence to cache nor a blip to retry, and it used to be filed as the
  // former — the silent tier downgrade the whole change exists to remove. And the `ai`
  // tier's loader now rethrows everything, so the one caller that arms a hold and voids
  // the call needs an arm that releases it: a rejection escaping there is a room withheld
  // for ever, which is the frozen room the enhanced tier already documents.
  // 686 -> 687 for one import: whether the map's art includes the EXIT label.
  ['src/app/art.ts', 687],
  // 567. Getting a room on screen and giving it a voice. Budgeted on arrival rather than
  // after growth: it crossed the 520 tripwire taking on the two post-art entry holds and
  // `loadExtraMusic`. The preload POLICY is deliberately not here — that is
  // `roomPreload.ts` — and what stayed is the ordering, which is this file's whole
  // subject: art first, then everything the room will need to sound and to play, each
  // held for by a flag this file owns.
  // 600 -> 608: the voice language. Each install says which language it is in (voiceSwitch.ts
  // keeps the record and does the reloading), and the room's Czech bodies became a function, so
  // an English room no longer fetches them for nothing and a switch back to Czech can.
  ['src/app/roomLoad.ts', 608],
  // 554. The map screen's navigation and the two things shown OVER it: the story pages
  // and the credits. Budgeted on arrival, having crossed the 520 tripwire when the
  // credits stopped painting whatever was ready: each tier now loads only its own roll,
  // behind a hold, so `openCredits` carries the tier choice and the faithful loader moved
  // out of it into a named function. That is the whole of the growth — `drawCredits` got
  // shorter, not longer. If this file takes on a third overlay, the credits are the
  // coherent piece to lift out (load + hold + a draw branch per tier), not the map.
  //
  // 580 -> 583 for the touch Options hand-over: the map corner is one of the two doors
  // into the Options face, so a touch device has to be turned away here as well as in
  // `panel.ts`. The guard is three lines; the rest is the note on what deliberately is
  // NOT set with it (no `mapOverlay`, so the panel column never floats over the map),
  // which is the part a later reader would otherwise have to reconstruct.
  // 583 -> 585: import and map-arrival notification; no review policy lives here.
  ['src/app/mapNav.ts', 585],
  // New entry: the layout rework took this over the 520-line threshold. The CODE shrank
  // (162 -> 138 lines, 9 -> 5 exported functions; the elastic stage box and its two per-mode
  // ceilings are gone). What grew is the prose: the file now opens with the RESULT it is
  // supposed to produce, because stating only what each mechanism was for is how two defects
  // came to be locally reasonable and jointly wrong. The cell ceiling and VIEWPORT_MARGIN
  // carry their measurements with them for the same reason — the numbers are the argument,
  // and a reader who cannot see them will reasonably assume they were guessed.
  // 560 -> 580: MAX_CELL_PX gained a touch counterpart and its rationale now carries the
  // measurements for both values rather than for the one I first proposed.
  // 580 -> 585: `computeStageLayout` gains `panelBeside`, for the desktop app's panel in a
  // window of its own (`panelWindow.ts`). One parameter and its one use; the rest is the
  // note on why it is not `reservePanel` (the object-size reference changes too).
  // 585 -> 600: `PANEL_MAX_SCALE`, the side panel's size cap (Martin, 2026-12-16: it was
  // 297px wide in a 2048-wide full screen). The constant carries why 1.25, and
  // `computeStageScale` gains the one branch that gives the stage the width past it.
  ['src/app/layout.ts', 600],
  ['src/render/glScreen.ts', 1150],
  // 1 120 -> 1 200 for the absent/failed split in loadAiRoom (assetFetch.ts): three
  // outcomes where there were two, plus closeDecoded so a rejected load does not leak
  // the bitmaps it had already decoded — which matters now that such a load is retried.
  ['src/render/roomAi.ts', 1200],
  ['src/core/room.ts', 1060],
  // 800 -> 830 for the gspec=42 ZX stripes: BG_FS gains `uZx` + a band texture, and the
  // two entry points share one `bgPass`. The stripes are the LAST gspec the `ai` tier
  // handed back to the faithful compositor, so this buys the tier its independence — see
  // the PR. The sequence itself is not here: it is `src/render/zxBands.ts`, generated
  // once and shared with the faithful renderer, which is what keeps this to a uniform.
  ['src/render/glRoomAi.ts', 830],
  // Undo dialogue preservation was removed; exit's zrus_dialogy still discards the
  // private queue without resetting the active line or its completion callback.
  // 730 -> 733: the shared RoomScript contract gains a presentation-only restore hook;
  // MOTOR owns the motion policy, so replay need not know which room shakes.
  // 733 -> 753: `carriedSounds` on the contract, `set` callbacks handed the running script,
  // and `adoptDialogue`, which needs the private queue; rooms decide what to carry.
  // 753 -> 767: `fishDied`, a death's KSnd + Zrus_dialogy. It ends the private active line
  // and keeps what it dropped, so an undo of the death hands that back to `adoptDialogue`.
  // 767 -> 798: the hooks for undo-taken-back lines (`attemptFor`). The bookkeeping is
  // `src/core/heardLines.ts`; what stays here records the line `dialogy` starts and reads
  // the private queue and active line, which a carried line and DEUTSCHE's aside need.
  // 798 -> 805: `canSay` and its hook, which rooms ask before queueing an added line. The
  // lines themselves are data (data/addedLines.ts).
  ['src/core/script.ts', 805],
  // 720 -> 780 for `backgroundZx`, the canvas-2D half of the same change: the stripes
  // masked by the wall's alpha, plus the `paint`/`paintBg` split that lets it reuse the
  // wobbled-background half rather than copy it.
  ['src/render/aiTarget.ts', 780],
  // 680 -> 710 for the two things a room's music needs now that ROOM ENTRY owns its
  // download (it has to: only the entry can fail on it). `decodeMusic` is the fetch-free
  // half of `playMusic`, split out so a track that does not arrive fails the entry instead
  // of being swallowed by the "stay silent" path that is right for the menu; and
  // `beginMusicLoad` lets a start JOIN that download, because a download outside the
  // engine is invisible to `musicBufs`/`musicStarting` and KANKAN re-cues its track on the
  // first idle tick — fetching and decoding the same 1.24 MB file twice.
  //
  // 710 -> 739 for the asset door: the two music fetches here were the last bare `fetch`
  // calls in the audio layer, and "stay silent" is no longer one of the answers this file
  // is allowed to give (test/asset-fetch-discipline.test.ts). Both catches now hand the
  // reservation back and RETHROW — unless the start was already superseded, which is the
  // guard every other loader in the codebase has and this one did not: a 5-7 MB track
  // nothing cancels can outlive the room that asked for it and fail minutes later, over a
  // room whose own music is playing. `musicSnd` also returns its download instead of
  // voiding it, so the rejection has an owner and a test can hold it.
  //
  // 739 -> 790 for the in-flight JOIN on the `music()` path. `playMusic` has joined
  // `musicLoads` since room entry took over the room's own track; `playMusicFile` — the
  // path a room SCRIPT cues — had not, and DRAKAR1 cues `rybky04` (5.75 MB) from its own
  // `init`, i.e. inside `buildRoom`, which the entry's preload of that same track then
  // raced. Two concurrent writes of one cache entry that size fail with
  // net::ERR_CACHE_WRITE_FAILURE, so the entry would have ended the session over a file
  // the script was fetching successfully. The load also goes through `decodeMusic` now,
  // which is what attaches the file's native rate — a buffer decoded here and later
  // started by `playMusic` used to loop at the default 22 050 Hz whatever the file said.
  //
  // 790 -> 830 for the compressed voice packages. A package now arrives in one of two
  // forms and the engine tells them apart by looking (`isFfs2`), so `loadGlobal`/`setRoom`
  // became async and gained `makePkg` between them. The DECODE itself is not here — it is
  // `src/audio/ffs2Decode.ts`, which is also where the reasoning about why every segment
  // is decoded up front lives. What is left in this file is the package lifetime, which is
  // this file's job: `Pkg` gains its decoded buffers, so dropping a room's package drops
  // its ~13 MB of speech with it, and `cache` narrows to the one package that still ships
  // as the 1998 `.ffs`.
  //
  // 830 -> 850 for the prepare/install seam, which is a correctness fix rather than a
  // feature: installing a package used to be synchronous, so the caller's "is this still
  // the room the player is in?" check was the last word. Decoding on the way in put
  // 50-100 ms between that check and the install, in which a slow room A could replace
  // the package room B had already installed. `prepare` returns a decoded package and
  // `installRoom` puts it in place without yielding, so the check is the last word again.
  // 850 -> 1015 for surviving the app switcher, which took three tries to get right and
  // the file carries the reasoning so nobody spends that time again. iOS moves a
  // backgrounded context into `'interrupted'`, a WebKit state the spec does not have and
  // `AudioContextState` does not name, so `ensureCtx`'s "is it suspended?" nudge was blind
  // to the one case that mattered and the game came back from the app switcher silent for
  // ever. Widening that check did not fix it, and neither did resuming on a touch: measured
  // on an iPhone 12, `resume()` from 'interrupted' REJECTS with "Failed to start the audio
  // device", and on the way back the context announces `'running'` while its clock stands
  // still and it plays nothing. Nothing it says about itself can be believed, so the fix
  // hangs on the one honest signal — the interruption is announced (`onStateChange`) — and
  // replaces the context rather than reviving it (`rebuildCtx`, plus `musicUrl`/`musicLoop`
  // to put the room's music back). `verifyAudible` then checks the replacement's clock is
  // moving instead of assuming, because assuming is what the first two attempts did.
  //
  // All of it is the context's lifetime, which is this file's job: extracting it would
  // mean handing another module the graph, the music channel and the kill bookkeeping.
  //
  // Raised 1015 -> 1035 for the modal-pause half of the same bug. An interruption that
  // arrives while the help overlay is up must be remembered until the overlay closes, so
  // three places that used to drop it (scheduleRebuild, verifyAudible, setModalPause) now
  // hand it on, and each needs the reasoning next to it — the flag is invisible state and
  // the failure it prevents is silence, which nothing else in the file would explain.
  // Raised 1035 -> 1045 for the speculative-resume catch in ensureCtx. iOS refuses a
  // resume outside a user gesture, and unhandled that refusal reached the boot error
  // handler and put the fatal overlay over a healthy game — found on a device, so the
  // comment carries what the device taught and why swallowing it is right here.
  //
  // Raised 1045 -> 1080 for `logAudio`, `pageVisibility` and their call sites. The interruption repair runs on
  // a timer, invisibly, and can end in a silence that no longer tries; until these lines
  // it left no trace, so the only report it could produce was "sometimes I have to touch
  // the screen". Diagnostics for a failure this quiet are not optional extras.
  //
  // Raised 1080 -> 1115 for `handleVisible`, once those diagnostics said what was actually
  // wrong: iOS announces the START of an interruption every time and the END only
  // sometimes, so the repair that hangs off the announcement usually never ran. The app
  // returning to the screen is the trigger that is always there. Most of the additions are
  // the comment, because the reason this trigger was passed over the first time is a good
  // one and the answer to it — early is survivable, absent is not — is the whole point.
  // 1115 -> 1119: `killVoices(except)`, so an undo can leave a room's carried sounds
  // playing (RoomScript.carriedSounds) while it silences everything else.
  // 1119 -> 830: the Web Audio half — the context, its buses, and the whole iOS
  // interruption repair — moved to `src/audio/webAudioBackend.ts` behind `AudioBackend`,
  // so the native host can supply its own. What is left is the policy.
  // 830 -> 845: a global package can be replaced in place or dropped, which is what a change of
  // voice language does to x00's English cheers, x01-x03 and the restored lines.
  ['src/audio/audio.ts', 845],
];

/** Slack below which a budget is stale enough to be worth lowering. */
const RATCHET_SLACK = 120;

/**
 * The directory the budgets exist for, and the size at which a file in it has to join
 * the list above.
 *
 * Every line count here and below is the one this file measures with —
 * `split('\n').length`, which is `wc -l` plus one on a newline-terminated file. Mixing the
 * two meters is an easy way to publish a number that is off by one, so this file uses one.
 *
 * ── Why a threshold, and not a limit on everything ────────────────────────────
 * The obvious generalisation — cap every file — is the wrong shape, and this repo already
 * measured why: size only costs when it meets churn. `src/rooms/banka.ts` is 896 lines and
 * has been touched twice in the project's history, because there is one file per room; a
 * budget on it would be noise, and noise is how a guard gets ignored.
 *
 * The gap this closes is different. The list above is hand-curated, so it only protects
 * files somebody remembered to add — and after `main.ts` was decomposed, the modules that
 * came out of it (117-442 lines) are exactly where new code now lands, per rule 1 in
 * AGENTS.md. Nothing was watching them.
 *
 * So rather than capping them, this requires that a file which grows past the threshold be
 * given an explicit budget. That is not a refusal either: it forces the same sentence the
 * budgets themselves exist to force, at the moment the file starts to matter, instead of
 * whenever someone next happens to look.
 *
 * Scoped to `src/app/` because that is where churn concentrates: `main.ts` alone accounts
 * for 84 of the 180 commits in the project's history, against six for the whole of
 * `src/rooms/` (`git log --oneline --no-merges -- <path>`).
 *
 * The threshold is 520 because the largest unbudgeted file in `src/app/` today is
 * `art.ts` at 503: high enough to be silent on the status quo, low enough that the next
 * file to grow into the hundreds trips it. It is a round number chosen from the current
 * distribution, not a law — if it turns out to fire on something that should not be
 * budgeted, move it and say so.
 */
const WATCHED_DIR = 'src/app';
const MUST_BE_BUDGETED_OVER = 520;

describe('file budgets', () => {
  for (const [path, max] of BUDGETS) {
    it(`${path} stays within ${max} lines`, () => {
      const lines = readFileSync(path, 'utf8').split('\n').length;
      expect(
        lines,
        `${path} is ${lines} lines, over its ${max}-line budget.\n` +
          `This is not a refusal: if the code belongs here, raise the budget in this same PR ` +
          `and say why in the description. If it does not, a new module is the cheaper home — ` +
          `see AGENTS.md, "Keeping this cheap to change".`,
      ).toBeLessThanOrEqual(max);
    });
  }

  it(`every ${WATCHED_DIR} file over ${MUST_BE_BUDGETED_OVER} lines has a budget`, () => {
    // A tripwire, not a cap: crossing the threshold does not fail because the file is too
    // big, it fails because nothing is watching a file that has become worth watching.
    //
    // RECURSIVE, and that is not incidental. A non-recursive read would do the same job
    // today — `src/app/` is flat — but it would also disarm itself the first time somebody
    // grouped the modules into `src/app/screens/`, `src/app/state/` and so on: the scan
    // would return directory names, the `.ts` filter would drop every one, and this test
    // would pass while watching NOTHING. That reorganisation is the natural next step after
    // a decomposition, so it is exactly when the guard must not quietly stop working.
    const budgeted = new Set(BUDGETS.map(([p]) => p));
    const scanned = readdirSync(WATCHED_DIR, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
      .map((f) => `${WATCHED_DIR}/${f.split(sep).join('/')}`);
    const unwatched = scanned
      .filter((p) => !budgeted.has(p))
      .map((p) => ({ path: p, lines: readFileSync(p, 'utf8').split('\n').length }))
      .filter((f) => f.lines > MUST_BE_BUDGETED_OVER);

    // ...and a floor under it, for the same reason `test/readme-map.test.ts` asserts the
    // README actually contains maps: a check that silently scanned nothing would pass.
    expect(scanned.length, `no .ts files found under ${WATCHED_DIR}/ — the scan is broken`).toBeGreaterThan(5);

    expect(
      unwatched.map((f) => `  ${f.path}: ${f.lines} lines, no budget`).join('\n'),
      `A file in ${WATCHED_DIR}/ has grown past ${MUST_BE_BUDGETED_OVER} lines without a budget.\n` +
        'Add it to BUDGETS above, at its current size plus a small working margin, and say in ' +
        'the PR description what it now owns. If it should not be that big, a new module is ' +
        'the cheaper home — see AGENTS.md, "Keeping this cheap to change".',
    ).toBe('');
  });

  it('budgets track the code, so a file that shrank gets a lower ceiling', () => {
    // Without this the budgets only ever record the high-water mark, and the guard stops
    // meaning anything the moment a split lands. Reported together so one run tells you
    // every number to change.
    const stale = BUDGETS.map(([path, max]) => {
      const lines = readFileSync(path, 'utf8').split('\n').length;
      return { path, max, lines, slack: max - lines };
    }).filter((b) => b.slack > RATCHET_SLACK);

    expect(
      stale.map((b) => `${b.path}: ${b.lines} lines vs ${b.max} budget — lower it`).join('\n'),
      'these budgets have gone slack; ratchet them down',
    ).toBe('');
  });
});
