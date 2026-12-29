# Fish Fillets port — Known issues

Open/known issues found during the port. Each entry: symptom, what's known, where to look,
next steps. Keep resolved items (with the fix) rather than deleting, so the history is kept.

Severity: 🔴 breaks play · 🟠 visible/audible glitch · 🟡 minor/cosmetic · 🔵 investigation lead

## Test interface: 🟡 `__ff.setRenderer` does less than the real `setRenderer`
- **Symptom:** switching the render backend from a probe does not do everything switching it
  from the game does. No known misbehaviour — filed because it is a silent difference between
  the path the tests exercise and the path a player takes, which is the kind of gap that makes
  a green suite mean less than it looks.
- **What's known (noticed 2026-08-12 while extracting `src/app/renderSettings.ts`):**
  - `setRenderer()` (now `renderSettings.ts`) assigns the backend, calls `enableWebgl()` when
    switching to WebGL, persists `ff.renderer`, syncs the dev-bar select, forces a room repaint
    and wakes the loop, then refreshes the info caption.
  - `__ff.setRenderer` (`debugHooks.ts`) assigns, calls `enableWebgl()` and persists — and stops
    there. No dev-bar sync, no forced repaint, no wake, no caption.
  - So a probe that switches to WebGL and immediately samples a frame may be sampling one the
    old backend painted, unless it waits for a repaint some other way. The probes that do this
    all wait on their own conditions, which is why nothing fails today.
- **Where to look:** `src/app/debugHooks.ts` (`setRenderer` hook), `src/app/renderSettings.ts`
  (`setRenderer`, `setRendererValue`).
- **Next steps:** most likely the hook should just call the real `setRenderer`. Deliberately NOT
  done as part of the `main.ts` decomposition: the probes are the external oracle for that work,
  and changing what a test hook does while using it to prove a refactor is exactly the trap this
  repo has already written down. Worth its own small PR, with the suite re-run to see whether any
  probe was quietly depending on the lighter path.

## Layout: 🟡 a taller desktop window can make a width-bound room slightly smaller

- **Symptom:** on the DESKTOP target only, dragging a window taller can shrink a room that is
  width-bound, by up to **4.4%** in the shipped `medium` and **10.6%** in `fill`. Never happens
  in `fixed`, never in touch mode, and never on the width axis.
- **Why (measured 2026-08-31):** the faithful control panel is reserved in NATIVE px, so its
  on-screen width is `167 x stageScale`. On a height-bound window a taller viewport raises
  `stageScale`, which widens the panel, which takes width from a room that was already bound by
  width. `contentScale` then follows it down.
- **Narrowed since 2026-12-16:** the panel stops growing at `PANEL_MAX_SCALE` (1.25), so past
  that a taller window no longer widens it. The effect is left only on windows small enough for
  the panel to be under its cap (`test/layout.test.ts` still pins it as present).
- **It is an impossibility, not an oversight.** The panel cannot be all three of: a constant
  size in every room and scaled with the stage (which is what makes object size room-independent,
  the faithful core of `layout.ts`); guaranteed to fit the viewport; and harmless to a
  width-bound room when the window grows taller. Making it the third means sizing it from the
  width alone — `167 x availW/967` — which is a panel 345px wide and 879px tall on a 2000x552
  window. Accepted deliberately by Martin, 2026-08-31.
- **It is better than what it replaced:** the pre-rework layout had the same defect and slightly
  worse (-4.8% against -4.4%), plus a second cause (`STAGE_EDGE` in native px) that the rework
  removed entirely — the width axis and both touch axes are now monotone, where none of them were.
- **Where to look:** `src/app/layout.ts` (the header's "the one property that does NOT hold"),
  `test/layout.test.ts` ("the panel exception is only ever on the HEIGHT axis"), which asserts it
  is PRESENT so that removing it cannot go unnoticed. `npx tsx tools/sweep-layout.mjs --mono`
  reports the worst cumulative loss per target.
- **Next steps:** none proposed. If the panel is ever redesigned, this is the constraint to
  revisit; `tools/layout-lab.html` is where a candidate would be shown first.

## Audio: 🟠 KUFRIK demo "beep" right after the steel pipe drops

- **Symptom:** During the KUFRIK automatic demonstration, when the steel pipe (item 4, heavy)
  drops, the falling-steel sound plays fine and *immediately after* a high-volume sustained
  "BEEEEP" plays that "sounds like a broken sound file".
- **What's known (investigated 2026-07-03/04):**
  - The falling-steel sound is `sp-ocel1`. It decodes **perfectly** — a clean metallic clang
    that decays smoothly to silence (peak 15868 → 200, no clipping/garbage tail). NOT the beep.
  - Via the per-sound console log (`🔊 [sound] …`), the beep occurs **right after** `sp-ocel1`
    (@71070ms in one capture) with **no other sound logged** for the beep.
  - Every buffer-source path logs (one-shots `play`, tracked `snd`/`sndcyc`, music
    `music-file`/`music-loop`); buffer rate is correct (22050 Hz). So the beep is **NOT a played
    sound file** — it's an **unlogged Web Audio artifact**.
  - The big fish does NOT die here (no `sp-smrt2` logged), so it's not the death cry.
- **Leading hypothesis:** a **degenerate looping source** — a looping sound (the `kufrik` music
  or a `SndCyc` effect) whose loop region collapses to a tiny segment → it buzzes continuously.
  Logs once when started, then loops silently (matches "sustained beep, nothing logged").
- **Where to look:** `src/audio/audio.ts` (`playMusic` loopStart/loopEnd, `startTracked` loop,
  `snd`/`sndcyc`), `src/app/main.ts` music re-cue (`musiccyc` MusName -999). Debug:
  `__ff.soundLog()`, the `🔊 [sound]` console log (`AudioEngine.logToConsole`).
- **Next steps:** (a) log loop params (`loopStart`/`loopEnd`/`duration`) when a looping source
  starts — a degenerate loop shows `loopStart ≈ loopEnd`; (b) add a ~5 ms fade on stop/kill to
  cheaply kill click/pop artifacts; (c) capture ~3 s of output around the drop and inspect the
  beep's frequency/shape.

## Room solvability net — closed: every playable room replays clean

The solutions harness (`test/solutions.test.ts` → `test/solutionsHarness.ts` → the shared
`src/core/stepEngine.ts`) replays known-good FFNG solution move-strings per room and asserts
each ends **won, no death, 0 blocked moves**. That is now **70 of 70 mapped solutions —
every playable room in the game**. Run standalone with `npm run test:solutions` (the room
data is committed under `public/data`).

`KNOWN_DIVERGENT` in `test/solutionsMapping.ts` is **empty**, and no room is skipped. The only
two rooms without a recording are ZAVER #71 and SCORE #72, the ending and results screens,
which are not puzzles and are excluded by design.

A recording is **room data**, not a corpus the harness goes and fetches: it lives on the
room's `RoomScript` as `solution`, out of the generated `src/rooms/solutions.ts`.
`test/fixtures/solutions/*.moves` is the staging area. To add one: drop `<slug>.moves`
there, pin it in `test/solutionsMapping.ts`, run `npm run gen-solutions`, and move the
pinned counts in `test/solutionsCoverage.test.ts` in the same change.
`test/solutionsData.test.ts` fails if the generated data and the staging area disagree.

Getting here closed a long-standing gap of nine rooms, and none of the nine turned out to be
what it was filed as — see Resolved. Two lessons worth keeping:

- **A recording can be wrong.** Before treating a failing replay as a port bug, check the
  recording is possible at all: `test/solutionsCorpus.test.ts` does that in ~1 ms per file.
- **Match a recording to a room on the level TITLE, not the slug.** FFNG groups levels under
  chapter names; reading a chapter as a level name is what kept POHON #58 written off.


## Rendering: 🟡 the `ai` tier's water wobble differs between the two backends

- **Symptom:** in the **AI-upscaled** tier only, the water wobble looks different depending
  on which room compositor painted the frame. On the GPU (WebGL, the default) it is smooth;
  on the canvas-2D fallback it steps in blocks, exactly as the 1998 engine drew it.
  `classic` and `enhanced` are identical on both backends and are unaffected.
- **This is deliberate, not a defect.** The 1998 engine displaced background row `i` by
  `round(wamp/2 · sin(i/wper + count/wspd))` NATIVE pixels — one value per native row,
  rounded to a whole native pixel, advanced once per 12.5 Hz logic tick. Magnified ×4 that
  is a 4-scaled-pixel step, held across runs of a dozen or more scaled rows, lurching eight
  times a second: the one element of a tier built on hi-res art that was still native
  resolution, on screen in 70 of the 72 rooms. None of those three quantizations is part of
  the RULE — they are how a 1998 bitmap index sampled it. `GlAiScreen` therefore evaluates
  the same curve per fragment, at a fractional shift, at `count + alpha`. The tier already
  does exactly this for the spec=1 mirror (`roomAi.ts`, drawMirror: sub-pixel reflection,
  "a free win from having real hi-res art"). Game state, timing and logic are untouched.
- **Why canvas-2D does not follow:** it composites the background as horizontal band blits
  and caches the whole ×S composite on `faze|count`. Matching the spatial half would be
  thousands of `drawImage` calls per rebuild; matching the temporal half would miss that
  cache on *every* display frame and re-blit a 2400×2100 canvas at the display rate. It is
  the fallback path — no WebGL2, context loss, the CPU-only frame effects — and it keeps
  the faithful sampling instead.
- **Side effect worth knowing:** Delphi's `Round` is banker's, so `round(±2.5) = ±2`. The
  quantized peak displacement was 8 scaled px where the data (`wamp/2 = 2.5`) asks for 10.
  The smooth curve at full size would therefore swing ~25 % wider than 1998 did, and
  without the steps it read as a much bigger sway. It is now drawn at 55 % of the FFR value
  (`RIPPLE.swell`, see the liberty below); `wamp`/`wper`/`wspd` are untouched game data.
- **Where to look:** `AiTarget.background` (`src/render/aiTarget.ts`) documents the split;
  `BG_FS` in `src/render/glRoomAi.ts` is the smooth path; `faithfulWobbleShifts` /
  `Canvas2dAiTarget.background` is the faithful one. The rule itself has one definition,
  `waterShift` in `src/render/framebuffer.ts`.
- **How it is guarded:** `tools/test-gl-room-ai.mjs` compares the two backends with
  `wamp = 0` forced (still water), so everything else stays byte-exact at the same gate;
  step 6 then pins the smooth curve against an independent JS reimplementation of the
  shader, scores it against the banded expectation as a negative control, and measures
  smoothness on the pixels alone. `test/roomAi.test.ts` pins the continuous rule against
  the faithful `waterShift` at every band mid-row.
- **The UI does not claim otherwise:** the software-renderer notice says the water is drawn
  at the original resolution, and the dev-bar Renderer picker says the same.
- **The water's tuning is a separate matter, and is a deliberate LIBERTY.** The GPU path
  draws the resampled swell at 55 % and adds fine waves that keep rising through the water
  (`RIPPLE` and `activeRipples`, `src/render/aiTarget.ts`). The 1998 engine had one sine and
  no more, so unlike everything above this is *not* a resampling of an existing rule. It
  was tuned on screen next to the 1998 sampling, whose whole-pixel steps look like a modest
  sway with fine motion always running through it. It is confined to the `ai` tier and the
  GPU backend, it scales off the room's own `wamp`/`wper` (no game data is edited), and
  `RIPPLE.amp = 0` with `RIPPLE.swell = 1` restores the pure resampled wobble exactly.
  Tune it live with `tools/ripple-lab.html` on the dev server.

## Audio: 🟡 two 1998 lines whose recordings do not survive anywhere

Found by `tools/sweep-sounds.ts`, which expands every sound name `URoom.pas` can build,
keeps only those passed to a call that actually looks a name up, and diffs the result
against both the release packages and ALTAR's master index in the GPL Delphi source.
Nine names come up; seven are now heard (five were name typos in the original, two are
restored in [`public/restored/`](public/restored/)). These two are not, and cannot be:

- **`mot-v-znovu1` (MOTOR #54, `URoom.pas:16869`).** `addv(30,'mot-v-znovu'+chr(48+random(2)))`
  is a 50/50 pick and only `mot-v-znovu0` shipped. It *was* recorded — ALTAR's master
  `Titl/motor.fft` has it (60416 samples) and the release's `054.ffs` is that stream with
  its 94690 compressed bytes cut out, every later offset shifted by exactly that. The
  audio survives in no distribution, fillets-ng included (`engine/cs` has only
  `mot-v-znovu0`, and `engine/code.lua:125` still rolls the same 50/50). The big fish is
  silent half the time he suggests restarting the engine, here and in FFNG.
- **`steel-x-ticho` (STEEL #55, `URoom.pas:9967-9968`).** `sndcyc('steel-x-ticho',-2)`
  twice, for the press hall's drone. The name is in no package, not in the master index,
  and not in fillets-ng — whose `steel/code.lua` drops the call entirely. The hum appears
  never to have been made; the room's package holds only `steel-m-0/1` and
  `steel-x-redalert`. Kept verbatim in `src/rooms/steel.ts:40-41`.

Neither is fixable without inventing audio, which is out of scope for a faithful port.
Should a build of the 1998 data containing them ever surface, both could be added by
extending the `WANT` table in `tools/build-restored-sounds.ts`.

## Undo and load: 🟡 what they still do not keep

Accepted, or faithful to the original. Triaged 2026-10-17 after the per-room undo fixes
(see the undo entries under Resolved).

- **An undo back across a death restart** (accepted, Martin, 2026-10-17). `restorePresentation`
  is handed the fresh attempt's script as `previous`. A room that carries its conversation
  or its schedule therefore takes the new attempt's, and a line may be said again: DRAKAR,
  DRAKAR1, LODE and the rooms of the "Undo …" entries under Resolved. A room cannot tell this
  undo from any other, so a fix would need a signal from the generic undo code. VES guards
  its head on its own.
- **A load made mid-sequence.** The original saves mid-dialogue (`CanSave`, `URoom.pas:26900`)
  and stores every item's Vars, not the queue (`uloz_promenne`, `URoom.pas:1721`). A load then
  restores, say, a talking flag with nothing queued to clear it, and the port does the same.
  Only rooms that carry their conversation through undo also settle such a load (their
  `restorePresentation` without `previous`). The others are left as in 1998.
- **`count` on a load.** `TRoom.Load` runs `InitItems`, which sets `count:=0`
  (`URoom.pas:1905`, `1479`). `count` then ticks only during the replay, and absolute `count`
  schedules restored from the save are not rebased. The port does the same. Only undo rebases
  (ZAVAL, TRUP, UTES, BANKA, PRVNI, VES).
- **BANKA's one-time "it is alive" line** compares `count` with `(10000 - kdy - kdy2) / 16`.
  No rebase keeps that exact, so after an undo it comes somewhat later.
- **What the scan can see.** `test/undo-stuck-scan.test.ts` tests only states the committed
  solutions reach. With `FF_UNDO_SCAN_SAMPLES` > 1 it also tests later repeats and the middle
  of a sequence, not only the first time each callback is pending. A transient strand that
  the next occurrence repairs before the solution ends (POHON's quarrel) passes unseen.
- **A one-time line with one version, said again after an undo** (open, 2026-12-20; decided per
  conversation). In a room whose dialogue flags come from the undo target, an undo back before
  such a line lets it fire again when the fish recreate its trigger, word for word each time.
  So does an intro that the rebuild's `init` queues again (TRUHLA). `attemptFor` (Resolved,
  below) helps only where the original has another version. What a room does with such a
  repeat is now decided per conversation in `src/data/undoRepeats.json` (`src/core/undoRepeats.ts`):
  replay, skip, once, an alternative fish line, backoff, or a 50 % / 25 % chance. A decision
  applies only to a conversation heard to the end of its last line, played again after an undo
  that took it back (one cut short replays in full); repeats from
  timers, restarts and deaths stay as in 1998, and with no entry nothing changes. The candidates
  come from `test/undo-repeat-scan.test.ts` (`FF_UNDO_REPEAT_SCAN=1`), and the decisions are made
  in the lines studio, `npm run studio:lines`. The studio lists by default only conversations
  with one fixed version: it leaves out those the room says again and again without any undo
  (LODE's battleships, ouches, idle chatter, DIRY's announcements) and those it varies itself
  (picked at random or by attempt, or with a line name built at runtime), whose versions the
  scan cannot all see and whose repeats are rarely word for word. The scan sees only what the committed solutions
  reach with one move undone and replayed; it loses step with the recording in ZDVIZ1, ZDVIZ2,
  RECYCLED, WIN, GRAL, PARTY2, MAPA and DISKETA, and the studio says where.

## Excluded by design (not issues)

- **ZAVER #71** — non-playable ending screen.
- **SCORE #72** — non-playable results screen.

## Resolved

### 🟡 Undo never reached the original's later-attempt lines — fixed 2026-12-20

In 1998 a player heard a room's triggers again only by restarting, and the rooms answer a
repeat through `pokus`: a shorter version, another variant, a line skipped. Undo replays a
trigger without touching `pokus`, so an undo player heard the first attempt's version every
time and never the rest. DEUTSCHE's elk said "Ja ruskij los" only on a second attempt, and
its aside, carried through undo, never came again at all.

An undo now counts the lines it takes back, per line, for the attempt
(`src/core/heardLines.ts`). A mid-room trigger reads `s.attemptFor(<its lines>)` where the
original reads `pokus`: the attempt number plus the times an undo took the trigger's lines
back, capped at 3. A line the player has not heard yet keeps its first-attempt version, and
with no undo the value is `pokus`. A line still being said through the undo is not taken back.

- DEUTSCHE (the elk aside, whose flag now rewinds unless the aside is still queued or said),
  ZAVAL, ZX, UTES, PAPRSKY, WIN, TRUP, KUCHYNE, GRAL, POTOPENA, BATYSKAF, RECYCLED, TETRIS.
- Not changed: reads of `pokus` in `init` and intros, KNIHOVNA's timed cycle, BATYSKAF's
  `count = 20` remark, TRUP's death remarks (their own `roompole` bookkeeping) and KORALY (its
  rule only splits 1–1000 from 1001+). Undo replays no intro, except TRUHLA's: TRUHLA is the
  only room that queues its intro in `init`, which every rebuild runs, so each undo queues it
  again. That is one of the repeats the open item above covers.

Covered by `test/undo-repeats.test.ts`.

### 🟡 BATYSKAF: "Should I turn it off?" before the alarm rang (a 1998 bug) — fixed 2026-12-19

`bat-v-vyp` was gated only on the clock being active, which includes its 50–129-tick pre-ring
countdown (same in FFNG `bathyscaph/code.lua:229`). Now also requires it ringing (`src/rooms/batyskaf.ts`).

### 🟠 Undo cut lines, left talkers mouthing and replayed openings in 14 more rooms — fixed 2026-10-17

Follow-up to the two undo entries below, by the same cause: the rebuild drops the queue,
restores the target's Vars and restarts the room's own time-driven state.

- **Lines cut** (nothing stuck): BARELY's slime, BLUDISTE's rhyme with the snail, ZELVA's
  "it's a turtle!", REAKTOR's sulking blob, JEDNICKY's clam, BOTTLES' grinning totem.
- **Talkers left mouthing until their next line:** the ZDVIZ1/ZDVIZ2 old man, DEUTSCHE's elk
  and parrot, POHON's prisoners (quarrel faces until the next quarrel), and MAPA's nine
  snails, frozen for minutes. MAPA was found by the scan's new sampling (`FF_UNDO_SCAN_SAMPLES`).
- **Performances restarted:** BATHROOM's whirlpool loop restarted, and its `tvor` stayed set
  until a creature loop next played. BANKA's slime colony started over from one blob.
- **Openings replayed after every undo:** MAPA's intro (`count = 10 + pokus`) and BATYSKAF's
  first remark (`count = 20`) are timed on `count` alone, and the rebuild restarts `count`.

These rooms now carry their conversation, as decided for NPC lines on 2026-10-16. The rules
are those of the entry below: callbacks act on the script running them, and dialogue state
and talkers come from the live script. A remark the undone move set off goes with the move,
a dead fish's lines do not carry, and a load leaves nobody mid-line. BATHROOM carries the
whirlpool and its gurgle. BANKA hands the live colony to the rebuilt script. MAPA and
BATYSKAF mark a script rebuilt after the opening's moment, and the guard sits beside the
faithful condition in `prog`. A load still replays them, as the original does.

Covered by `test/undo-cut-lines.test.ts`, `test/undo-talkers.test.ts` and the MAPA cases in
`test/undo-strands.test.ts`. BATHROOM and BANKA are in `test/undo-ambience.test.ts`, the
openings in `test/undo-schedules.test.ts`. Every carry case fails with the rooms reverted.
The "takes it back" cases guard against carrying too much.

### 🟡 Undo held back rooms' scheduled remarks — fixed 2026-10-17

The rebuild behind an undo restarts `count` from 0, and five rooms keep a schedule as
absolute `count` values in their Vars. The undo target's schedule therefore put the next
event as far off again as the time already spent in the room. Measured: after ~6 000 ticks,
one undo moved ZAVAL's next remark from 1 566 to 7 577 ticks away. TRUP and UTES behaved
the same way.

Affected:
- **ZAVAL** (`uz`), **TRUP** (`rozh`) and **UTES** (`rozhovor`): the room's recurring
  remark or conversation.
- **BANKA:** `kdy`/`kdy2`, its remarks on the creatures, and `fuja`, the "fuj" cooldown.
- **PRVNI:** `qnavod2`, the tutorial's fallback start, whose countdown began again.

Each now rebases the live schedule onto the restarted count in `restorePresentation`, as
VES does. PRVNI does so only while the tutorial is still pending.

Not exact: BANKA's one-time "it is alive" line compares `count` with a sum of the two
schedules. After an undo it comes somewhat later.

Covered by `test/undo-schedules.test.ts`. Every case fails with the rooms reverted.

### 🟠 Undo stranded talkers, locks and performances in 15 more rooms — fixed 2026-10-16

The same cause as the entry below, in rooms whose `set` callbacks run room machines. A point
banked while a sequence was pending restored Vars that wait for a queued `set` the rebuild
had dropped, and nothing else ever moves them on. Found with `test/undo-stuck-scan.test.ts`
(env-gated; 6 seeds × 3 idle waits over every solution room) and a read of each candidate.
The states that stuck, by room:

- **PARTY1:** the cabin windows stayed locked after the intro, so no passenger ever
  appeared.
- **MIKRO:** after a shush, the crabs never chattered again.
- **BATYSKAF:** the phones never rang again.
- **WIN:** the notepad stayed half-written.
- **PUCLIK:** the finished picture never revealed.
- **SECRET:** the stone mouth never performed.
- **DISKETA:** a virus mouthed for the rest of the visit and never chittered again.
- **ODPADKY:** the big fish pulled faces for ever.
- **CHODBA:** the light switch no longer cut a remark, and a robot dog mouthed for ever.
- **Talkers left mouthing** (and, where their machine waits for idle, silent for good): the
  KAJUTA1/KAJUTA2 parrot, the PUZZLE computer (the screen wobbled for ever), the SMETAK
  jellyfish (it ignored the ball), and the VLADOVA hook and skull. KAJUTA1 could also keep
  its screen shove armed for the visit.

Each of these rooms now carries its conversation as DRAKAR and LODE do:
- The `set` callbacks act on the script running them.
- Pending lines carry, NPC and fish alike, with the voices that speak them (`carriedSounds`).
- The dialogue flags and the talkers' state come from the live script; what the fish did
  comes from the undo target.
- A sequence the undone move started goes with the move: lifting a phone in BATYSKAF,
  assembling the picture in PUCLIK, a heckle the parrot started after the point in KAJUTA1,
  a remark on an undone push.
- A dead fish's lines do not carry (in KAJUTA1 that includes the parrot's "karamba").
- A load, which has no queue, leaves nobody mid-sequence.
- VITEJTE1's ruler and MIKRO's crabs, cut by undo before, play on.

Covered by `test/undo-strands.test.ts`. Every strand case fails with its room reverted.

**Not changed here:**
- An undo still cut a line in BARELY, BLUDISTE, ZELVA, REAKTOR, JEDNICKY and BOTTLES. A talker
  banked mid-line mouthed until its next line in ZDVIZ1/ZDVIZ2, DEUTSCHE and POHON. Both fixed
  on 2026-10-17 (see the entry above).
- An undo back across a death restart hands the rooms that carry the fresh attempt's
  conversation, so a line may be said again. DRAKAR, DRAKAR1 and LODE do the same. Accepted
  (see "Undo and load: what they still do not keep").

### 🟠 Undo stopped, restarted or stranded rooms' own performances — fixed 2026-10-16

Undo rebuilds the room, which silenced every sound, re-ran `init`, dropped the dialogue queue
and restored the previous point's script state, so a room's time-driven performance was
rewound with the move, or stranded:

- **DRAKAR1:** the band stopped mid-song and `rybky04` started again. A point banked during
  the music-to-band handoff lost the queued `set blok:=0`, and the band never came in.
- **DRAKAR:** a point banked during the roll-call lost the `set quvod:=-2` that ends it, and
  the crew never spoke again that visit. Rowers and talkers froze mid-line.
- **LODE:** `init` dealt empty boards under the restored score, so every later shot missed
  and the match never ended. Pending answers and falling ships were lost too.
- **KORALY:** the octopus tune was cut to its ending. **VES:** the amplifier loops
  restarted. The DRAKAR dog, BARELY duck, SMETAK clock and MOTOR hum loops were cut or
  restarted.

Rooms now declare `carriedSounds`, which an instant restore neither stops nor lets `init`
re-cue (`killVoices(except)`, `initQuiet.ts`), and hand the live state to the rebuilt script
in `restorePresentation`. DRAKAR1, DRAKAR and LODE carry all pending lines
(`Script.adoptDialogue`; their `set` callbacks act on the script running them), the fish's
included, except a dead fish's death lines. LODE also carries its boards, falling ship and
eroded wreckage. Subtitles of carried lines stay on screen (`SubtitleSystem.rebase`).
Whatever an undone move started or stopped still follows the move. Undoing the octopus shove
ends its tune, and undoing an amp's smash brings its loop back. A load, which has no queue to
carry, re-arms a stranded DRAKAR1 handoff and DRAKAR roll-call, and deals LODE a new match.

Covered by `test/drakar1-undo.test.ts`, `test/drakar-undo.test.ts`, `test/lode-undo.test.ts`,
`test/undo-ambience.test.ts` and `tools/test-music.mjs`. MIKRO's crabs, VLADOVA's skull and
VITEJTE1's ruler, cut by undo here, now carry too (see the entry above).

### 🟠 Exit farewells overlapped the same fish's dialogue — fixed 2026-10-07

The port played a farewell unconditionally at exit completion. Delphi checks the
speaker's `Talking` state at exit START and skips the farewell if that fish is already
speaking (`URoom.pas:24387-24414`). It then discards pending dialogue and clears both
fish's busy flags, without stopping the current voice, subtitles, or active dialogue
completion callback (`zrus_dialogy`, `URoom.pas:748-755`).

Restored in `StepEngine.startExit` / `Script.cancelPendingDialogue`. The chewing-gum
line belongs to the little fish even when the big fish exits, checks her voice, and
leaves the gum flag set, as in Delphi. This is intentionally not global speech
serialization: the OTHER fish may still be talking, and `Talking` ignores the sample's
final ~0.45 seconds. Covered by `test/exit-dialogue.test.ts`, `test/ambient.test.ts`,
and the existing `tools/test-exitwin.mjs` browser probe.

Exit-discarded dialogue is not retained for undo. That recovery was removed with the
undo dialogue-preservation changes on 2026-10-11; the exit-speech fixes above remain.

### 🟡 LODE's ball conversation looped forever (a 1998 bug) — fixed 2026-10-06

The branch that says "did you notice the real golf ball…" is gated on the `omicich`
countdown reaching 0 and never re-arms it (`URoom.pas:19401`). Once the countdown expires
(96–320 s of dialogue-free play), the conversation is queued again every time the queue
empties: back to back, every ~13 s, for the rest of the attempt. It was ported faithfully.
Now a deliberate deviation that sets `omicich = -1`, as FFNG does (`gods/code.lua:144`), in
`src/rooms/lode.ts`; covered by `test/lode-room.test.ts`.

### 🟡 The fish repeated themselves more than in the original — fixed 2026-10-06

Reported as "the same shout several times during a long solution". Most of that is the
original's design: room scripts re-fire conversations on timers (BATHROOM every 40–120 s,
KNIHOVNA cycling four talks through `roompole[1]`). Replaying the 70 committed solutions at
a human pace gives ~1 600 lines with ~750 repeats, all of them `URoom.pas` behaviour. Three
additional differences remain fixed:

- **StdKecej chattered in solved rooms.** `if zaznamy.rooms[roomnumber].savy[prv].dat<>0 then exit`
  (`URoom.pas:3357`) keeps the idle chatter off once a room has a first-solve record. Now
  `ChatterState.roomSolved` (`src/core/chatter.ts`), set by `armChatter` (`logicTick.ts`).
- **The no-repeat-last-three history was per room.** `poslhlasky` lives in `zaznamy`, the
  records, not the room (`URoom.pas:3367/3372`); the port reset it on every entry, restart and
  undo. It is now handed from timer to timer. Still a deviation: the original also keeps it
  across sessions, the port only for the browser session.
- **F3 restored `roompole` from the save.** The original saves every item's Vars but not
  `roompole` (`uloz_promenne`, `URoom.pas:1721`), and `TRoom.Load` leaves the bank alone, so
  a load within the visit kept the lines said since the save from repeating. The player's
  load now keeps the live bank (`restore`'s `keepRoompole`); GPU-loss recovery and the demo's
  checkpoint still restore it exactly.

**Undo dialogue preservation was reverted by request on 2026-10-11.** Undo again
rebuilds the room and restores the target's script snapshot without muting heard lines,
carrying pending dialogue, suppressing the opening, or scheduling interrupted-line
replays. Lines may repeat and queued lines may be lost, including across an exit.
`test/undo-dialogue.test.ts` covers this behavior through the real undo/restore path.
DRAKAR1, DRAKAR and LODE are the exception: their talk is part of a performance that runs
on time, and they carry it (see "Undo stopped, restarted or stranded…" above).

### 🟠 KUFRIK's first tutorial line ended in half a second of buzz — fixed 2026-08-16

The last 0.47 s of `002/help1` — *"Teď na nic nesahej, jen se dívej…"*, the first thing the
automatic demonstration says — decoded to a full-scale ~370 Hz square wave. It lands where help2
begins, which is why it was first reported as a defect in the big fish's next line.

**Not a decoding bug.** `src/audio/ffs.ts` was compared instruction by instruction with ALTAR's
`Decompres` assembler (`RSound.pas:258-333`) — `CBW; SAL AX,2; ADD DX,AX; ADD CX,DX` is exactly
`cdif += (int8)d << 2; clast += cdif`, 16-bit and wrapping — and matches byte for byte. On this one
sample the encoded deltas hand `cdif` a DC offset it never sheds from sample 137191, so `clast`
ramps into the rail and wraps until the sound ends. **The 1998 release plays the buzz too.**
Dropping the `<<2` gain destroys 1701 of the 1705 voices, so the gain is right; saturating instead
of wrapping does not rescue the tail either.

- **The one place `public/data/` is not the 1998 bytes.** Fixed in the package
  (`tools/fix-help1-buzz.ts`, idempotent, `--check` reports) rather than in the decoder, because
  the alternative was a runtime rule inspecting every decoded sample in the game to catch one
  known-bad block. `public/restored/README.md` explains why that directory exists rather than
  patching data, and this is the deliberate exception to it.
- **The edit is as small as the format allows:** only the delta bytes *inside help1's own
  compressed block* are rewritten — 9045 bytes in `5687632..5697976`. No token changes kind or
  size, so the package is the same length (9370022 B), `002.fft` is untouched, and all 48 other
  sounds in the room decode bit-identically. Verified by decoding the package before and after.
  (The tool's literal branch would rewrite a literal's control byte as well, keeping its high bit
  clear; help1's tail happens to contain no literal, so in the shipped bytes every control byte is
  untouched.)
- **The original stays auditable**, which is the point of the rule being bent. `002.ffs` is
  `sha256 5569e059dcf71255dbdac12725e46edea1ea4f478133673e187f7e5ee86ad26b` as ALTAR shipped it and
  `sha256 0ff5d925a62ec4c14b6a1d32139afd8d60b7c56f0d47674671e6ea4c7de07716` after the patch, so
  "the 1998 file plus exactly this edit" is checkable without excavating git history.
- **ALTAR's own compressor agrees with the edit.** Re-encoding the patched sound with
  `tools/lib/ffsEncode.ts` (ported from `PrZvuku/Uprevod.pas`) reproduces the patched bytes
  exactly, help1 included — the hand-written deltas are precisely what the original compressor
  emits for that waveform, so `public/restored/README.md`'s round-trip claim still holds.
- **The length is unchanged**, deliberately. `Audio.duration()` reads `delka`, so `dialogy`'s
  `voiceEndCount` still waits the full 6.69 s: the tail is silent, not absent. `help.cap` is a
  recorded input stream paced against these voice lengths, so shortening a line would move every
  line after it — including the `akce_load` the demo narrates with help7.
- **Seven other samples clip and recover** (4–67 ms bursts inside loud speech, followed by
  0.8–2.2 s of clean audio after the last wrap): `017/dr-4-stejne`, `030/re-k-spim`,
  `030/re-k-au`, and four in 052. They sound like a tick at worst and are **left alone**. Of the
  game's 1705 room voices, help1 is the only one that never recovers. The 113 global sounds
  (`x00`-`x03`) were scanned too: `x00/sp-smrt1` wraps five times and then recovers with 274 ms of
  clean tail, so nothing there needs doing either.
- Pinned by `test/help1-tail.test.ts`, which asserts the silence, the unchanged length, a digest of
  every other decoded sound in the package, and the SHA-256 of `002.ffs`.
- **Bears on the open "beep right after the steel pipe drops" entry above — but not the way it
  first looked.** `sp-ocel1` is a *global* sound (`x00`), not a room-002 one, and it decodes clean;
  so does every other sound in `x00`-`x03` and in room 002. What this entry does undermine is that
  entry's *reasoning*: it concludes "the beep is NOT a played sound file" from "no other sound was
  logged for the beep". help1 is a counterexample to that step — a voice that IS logged, and that
  6.2 s later turns into a sustained high-volume beep, in the same room, during the same
  demonstration, matching its symptom text. Before more work goes into the degenerate-loop
  hypothesis, establish when `sp-ocel1` fires relative to help1: if the two reports are the same
  beep, that entry is already closed.

### 🟠 The keyboard did not count as activity while a fish was talking — fixed 2026-08-16

Filed as a narrow ordering question (`dispatchHeldMove` busy-gates before `hracNespi`, while
`DalsiPrikaz` resets first). Looking properly, the port was missing the reset at a more basic
level: **no keydown handler called `hracNespi` at all.**

`TRoom.FormKeyDown` runs `hrac_nespi` as its **first statement** (`URoom.pas:26787`) — before
the held-key gate, before the command is even mapped. Touching a key is the player being
awake, whatever the key does and whether or not it ends up doing anything. The port's only
keyboard reset lived inside `dispatchHeldMove`, downstream of `if (fishBusy(which)) return`,
so while a fish was mid-dialogue the keyboard stopped counting as activity entirely.

- **Symptom:** hold or tap a direction while a fish is talking and the game treats you as
  having walked away. Everything gated on `delay[]` then fires the moment the dialogue ends:
  PRVNI #1's "why aren't we moving?" tutorial hint (`prvni.ts:73`), KAJUTA2 #49's "we should
  think" exchange (`kajuta2.ts:170`), NCP's grin at the seahorse — which has an *upper* bound
  of 40, so it can be suppressed rather than triggered (`ncp.ts:291,307`) — ZELVA #37's turtle
  seizing a fish (`zelva.ts:85`), and StdKecej's ambient chatter, whose clock `hracNespi` also
  resets (`logicTick.ts:60-63`).
- **How big:** measured by the probe below, 12 game ticks of hammering keys at a busy fish
  left `delay` at **25**; it is **≤ 4** now. Dialogue is common, and several gates trip at 40.
- **Fix:** one `hracNespi()` in the keydown listener, gated on being in a room because this is
  the ROOM form's handler (`main.ts`, before the cheat buffer — the original feeds every key
  through that too). The call in `dispatchHeldMove` is **removed** rather than reordered:
  `DalsiPrikaz`'s `hrac_nespi` (`:26985`) is in its SHOWMODE branch, i.e. it is how a
  *replayed* command counts as activity, which is why `cutscene.ts` and the solutions harness
  call it and the live held-key path should not. Keeping it would reset on every engine-driven
  repeat tick, a stronger reset than the original's, which refreshes on the OS's own key
  repeat.
- **Also fixed, same cause:** a fast-forward load (`advanceLoadmode`) replays thousands of
  recorded moves while the player watches and touches nothing, and did not reset on
  completion. The original's loadmode branch ends `LoadDone; kdo:=0; ...; hrac_nespi`
  (`URoom.pas:24111`).
- **Covered by:** an assertion in `tools/test-busygate.mjs`, which already stages a busy fish
  and hammers every input surface — the natural home, and no new probe launch. It reads a new
  `__ff.delay(which)` hook. Verified to fail (`delay=25`) with the fix reverted.

### 🔵 The last nine uncovered rooms — closed 2026-08-16, taking the net from 63/72 to 70/72

Seven rooms had "no known solution" and two more had a recording that was not theirs. The
common cause was that the corpus came from **one** source, `alfonz19/ff-ng-saves`, which is
one player's collection — and the missing entries had been read as "no solution exists".
Brian Raiter's archive (<https://www.muppetlabs.com/~breadbox/fillets/>) has every level of
both the original and FFNG. Six of its seven relevant recordings replayed **won / no death /
0 blocked on the first try, unmodified**; the seventh exposed a harness bug (below).

That is the lesson worth keeping: none of the nine was the thing it was filed as, and none
needed a change to the game.

**CHODBA #56 (`corridor`) — a corrupt recording, filed for months as a port bug.**
It sat in `KNOWN_DIVERGENT` as "the divergence is **deep** in the 3669-move solution, once
the dark/light switch and the two autonomous robo-dogs come into play — their patrol desyncs
from the recorded cadence", with a prescription to compare dog timing against `URoom.pas`.
Every part of that was wrong, and following it would have started ~3 000 moves from anything.

- The divergence was not deep: the first blocked move was **index 25 of 3669**, the little
  fish's very first move, right after 24 big-fish moves that replay perfectly.
- The room was the right one. FFNG's `corridor` is 34×37 like the port's #56 and
  `script/corridor/models.lua` places `fish_small` at (27,6) and `fish_big` at (4,5) —
  exactly where the port's `.ffr` puts them. The fish identities are not swapped
  (`ModelFactory.cpp:110`/`118`: lowercase = small, uppercase = big).
- What blocked move 25 was ordinary geometry: the 5-cell heavy pillar plugging the ceiling
  hole at x=30 falls at load onto (30,3)–(30,7) and seals the little fish's alcove —
  identical in FFNG.
- The recording could not have been recorded. A fish's X changes only through its own
  recorded left/right move, so a recording's horizontal span is a lower bound on the width
  of the room it came from; that little fish swept **1398 columns of a 34-column room**, in
  ~50 repeats of an `l r×24 d×18` block that never returned left. FFNG could not replay it
  either — `Room::makeMove` throws `LoadException("load error - bad move")` on the first
  refused symbol, and `Unit::goRight` records a symbol only for a move that succeeded or a
  turn. Only the little-fish channel was affected, which is why the file looked genuine.

Replaced with Amic Frouvelle's 523-move recording: won, no death, 0 blocked.
`test/solutionsCorpus.test.ts` now checks every recording for that class of defect before
the replay runs, and `ReplayResult` reports how many moves were actually **applied** —
reading `blocked / steps` as a rate is what made a case-swapped replay look like a near miss
("6 blocked of 3669" was 6 of 15 applied, after which a fish died) and put a fish-identity
swap on the table in the first place.

**POHON #58 — a chapter name read as a level name.**
This file and `solutionsMapping.ts` both said FFNG's `rush` was "a *redesigned* 37×37 level
with colored pistons, **not** the original 41×38 beast-push room". `rush` is indeed not
POHON, but it is not a redesign of it either, and the framing hid the fact that FFNG ships a
faithful POHON. `script/propulsion/` is 41×38 with `fish_small` at (32,26) and `fish_big` at
(14,12) — cell-for-cell the port's #58 — and `worlddesc.lua:787` names it en "The Real
Propulsion" / cs "Skutečný pohon" under the chapter **"UFO"**, which is `roomTable.ts:82`
verbatim. `worlddesc.lua:990` names `rush` "Filled Car Park" in the chapter "Branch of the
New Generation", one of nine levels FFNG added that the 1998 original never had. POHON now
replays clean in 1964 moves; `rush` stays in the corpus, unmapped.

**ZELVA #37 (`turtle`) — a gap in the replay harness, not in the port.**
The one recording that did not pass first time, and the only one of the nine that pointed at
real code. The port refused moves the recording made — the big fish blocked on `L` twelve
times in a row at (5,31) — and the little fish died 111 moves into 620.

`DalsiPrikaz` calls `hrac_nespi` as it reads each command out of the capture file
(`URoom.pas:26985`), exactly as a keypress (`:26787`) or a click (`:26871`) does. The
headless harness never did, and nothing else in the shared step-engine resets the idle
timers — `hracNespi` lives in `src/app/`, and the browser's own replay path calls it
(`advanceReplay` in `replayMode.ts`). So `delay[]` only ever grew during a replay, and ZELVA's telepathic
turtle — which seizes a fish and walks it across the room once **both** fish have idled 40
ticks (`zelva.ts:85`) — possessed the big fish partway through every replay, drove it off
the recorded route, and refused the player's commands while it did.

ZELVA is the only room that gates on those timers, which is why nothing else ever noticed.
One `room.hracNespi()` at the harness's command-dispatch point fixes it; the room then
replays won, no death, 0 blocked.

**LODE #19, SPUNT #29, BARELY #44, GRAL #64** — no diagnosis needed. `gods`, `atlantis`,
`barrel` and `grail` all replay clean, unmodified. LODE and GRAL had the additional
`gspec:=9` history below.

### 🔴 WIN #68 (`windoze`) — the gspec=5 bonus level was unplayed and unported — fixed 2026-08-16

The room sat in `KNOWN_DIVERGENT` recorded as a port bug, with both fish dying in the bonus.
It was never a port bug: the port's physics and its `WIN` script replay the bonus level
exactly. What was wrong was the decoder, two unported `gspec=5` behaviours, and the
recording, which encodes FFNG's control handover rather than Delphi's. Kept at length
because it is what the answer looks like when a "port bug" turns out not to be one — CHODBA
#56 above was the next such case, and turned out not to be a port bug either.

1. **The move decoder dropped a quarter of the solution.** `solutionsHarness.ts` silently
   discarded any character it could not decode, so the 214 `w/x/y/z` bonus moves (27% of
   the 783) never ran and nothing said so. The decoder now models the elderly pair —
   `w`=up, `x`=down, `y`=left, `z`=right, read off FFNG's model kinds `fish_extra-wxyz` /
   `fish_EXTRA-WXYZ` and `ModelFactory::parseExtraControlSym` — and an undecodable
   character now throws instead of shortening the replay.
2. **gspec=5 was documented as cosmetic and is not.** `URoom.pas:24825-24880` completes
   every move/turn/fall on its first frame while the bonus is running, the `repeat/until`
   at `24927-24928` resolves the whole move-plus-fall chain inside one tick, and
   `26997-26998` takes control away from an elderly fish already parked at x=1. None of it
   was ported; the first two are now in `src/core/stepEngine.ts` and the active-fish switch
   in `src/app/logicTick.ts`.
3. **FFNG and Delphi open the bonus at different moments**, so the corpus string hands
   control to the elderly fish two moves before a Delphi-faithful port can accept it.
   Delphi triggers on a position (`URoom.pas:17944`); FFNG triggers on a *blocked* push
   whose obstacle chain reaches the window (`script/windoze/code.lua:64`, `Rules.cpp:615`),
   and a blocked push is never recorded — so the corpus contains no characters for the
   handover at all. The recording is reordered to enter the bonus at the one point on its
   own route where the big fish reaches Delphi's trigger column through open water; the
   eleven inserted characters and why they are neutral are in
   `test/fixtures/solutions/README.md`.

### 🔴 LODE #19 was missing `gspec:=9` (push-out win condition inert) — fixed 2026-07-27
- `LODE_InitProgramky` (URoom.pas:7930) declares LODE a **push-out room**: you win by
  shoving one of the two gods off the room edge, and the fish are **not** allowed to exit.
  `src/rooms/lode.ts` `init()` ported every other line of that block but dropped `gspec:=9`.
- Two player-visible consequences: the faithful `Spec9` marks (URoom.pas:19488/19640) were
  never consumed, so the cork exit-slide (`stepEngine.ts`, gated on `gspec === 9`) never
  ran and the room could not be won by pushing; and a fish walking off an edge wrongly won
  the room, which the original forbids (`if (gspec<>9)and(kontroluj_okraje>0)`,
  URoom.pas:24295).
- Fix: restore `s.room.gspec = 9` in `src/rooms/lode.ts` `init()`. `vytlacit` needs no
  change — LODE never overrides the default 1 (URoom.pas:1445). Regression coverage in
  `test/lode-pushout.test.ts`. All eight Delphi `gspec:=9` room inits now match the port
  (LODE, SPUNT, ZELVA, BARELY, MAPA, POHON, GRAL, DISKETA), as do gspec 2/3/4/5/42.
- Follow-on 1: restoring gspec=9 exposed an over-broad render gate — the enhanced
  (truecolor) background was gated on `gspec === 0`, so **every** gspec=9 room silently
  fell back to classic art. Only gspec 2/5/42 actually replace the room render, so the
  gate is now `classicOnlyBackground()` (`src/render/enhancedArtSource.ts`), and SPUNT,
  MAPA, POHON, DISKETA, GRAL, ZELVA, BARELY and LODE all show their enhanced background
  again (CPU/GPU parity still byte-exact — `tools/test-gl-room-enh.mjs`).
- Follow-on 2: `tools/map-ffng.ts` replayed physics only, so it saw `gspec = 0` everywhere
  and exited fish from push-out rooms — which is what made LODE/GRAL look like "catch-all"
  rooms and got them excluded from the solvability net. The tool now runs each room's
  `init()` for its `gspec` and suppresses fish exits in gspec=9 rooms; its `CATCHALL` list
  is gone and `test/fixtures/solutions/mapping.tsv` is unchanged by the switch.

### 🟠 Effects played too loud (clipped on loud overlaps) — fixed 2026-07-03
- Effects (landings, death cries, bubbles, room-script `snd`/`sndcyc`) were played at full VOICE
  volume (1.0) instead of the original's `snd_volume = 48/64 = 0.75` (voices stay at
  `talk_volume = 64/64 = 1.0`, RSound.pas:33-35). Loud near-full-scale effects overlapping (e.g.
  the `sp-smrt2` death scream + a landing) summed past 0 dB and hard-clipped.
- Fix: `EFFECT_VOL = 48/64` applied to those effect plays in `src/app/main.ts`; voices (dialogue,
  cutscene, exit cheers) and explicit `SndVol` unchanged. (Did NOT fix the separate "beep" above.)

## Notes

- Per-sound console logging (`🔊 [sound] <name> vol=<v> @<t>ms`) is currently ALWAYS ON
  (`AudioEngine.logToConsole = true`) — spams the console in normal play. Gate behind a toggle
  (default off) once the audio debugging is done.
- The KUFRIK demo (help.cap replay) cannot be fully reproduced headlessly: reaching the demo spot
  needs solving part of the tutorial, and the demo's save/load replays the move record (which only
  exists with real navigation). Verified piecewise, not end-to-end. A real `__ff.showmodeTrace()`
  capture from a live playthrough could seed a faithful end-to-end regression test.
- Two observables have no oracle at all. Found by a mutation-testing pass during the `main.ts`
  decomposition; both predate that work (their read/write sites were unchanged by it).
  - `roomVoicesSettled` / `roomVoicesReady` (`src/app/roomLoad.ts`): no vitest test and no UI probe
    reads them. The dialogue queue is gated on them, so a regression that let an opening
    conversation be consumed while the .ffs was still downloading would be silent.
  - `forceRoomRedraw` (`src/app/framePacing.ts`): removing it from the repaint condition in
    `renderLoop.ts` fails NO probe, because `sig !== lastRoomSig` independently covers the cases the
    probes exercise. It exists for the signature-INVISIBLE transitions (room entry, resize, fit
    change, pointer), which is exactly what nothing tests.
