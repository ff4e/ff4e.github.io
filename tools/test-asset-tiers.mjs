/**
 * UI test: every asset the game asks for, and what it costs the player when it does not
 * arrive.
 *
 * ── The rule ──────────────────────────────────────────────────────────────────
 * Each asset is declared at its call site as one of three tiers (src/render/assetFetch.ts),
 * and each tier has exactly one surface:
 *
 *  - **must have** → the failure screen. The session ends and the asset is named.
 *  - **should have** → the note in the `#notes` rail. Play continues, and the asset is named.
 *  - **nice to have** → nothing. Play continues and the player is not interrupted.
 *
 * A 404 and a dropped connection are different WORDS at every tier — a 404 must never
 * tell anyone to check their connection — but they are the same tier, because what an
 * asset costs does not depend on why it is missing.
 *
 * ── Why this is a table and not thirty probes ─────────────────────────────────
 * There are about twenty kinds of asset, and a probe apiece would be ~30 × 7 s of wall
 * clock that nobody would keep current. Each row below is `{ tier, label, url, reach }`:
 * break that one glob, drive the game to the point that needs it, and assert the surface
 * the tier promises — with the WORDING checked, because "the game stopped" is not the
 * claim. Adding an asset class adds a row, not a file.
 *
 * Most must-have rows are boot-time and reached by a reload, which is also the cheapest
 * way to guarantee the fetch actually happens: an asset already in the browser cache
 * issues no request, so a route that is never hit would make the row pass having tested
 * nothing. §0 measures that for one row rather than assuming it for all of them.
 *
 * ── The section this file exists for ──────────────────────────────────────────
 * §3. The previous version of this policy made every asset fatal, and the world map
 * fetches a room's name plaque FROM THE DRAW PATH — opening or hovering a room asks for
 * it — so moving the mouse across the map could end the session. §3 drives that same
 * gesture against a dead server and asserts the game does not so much as blink. It is the
 * regression test for the bug this whole branch is a correction of.
 *
 * ── The exception, which matters more than the rule ───────────────────────────
 * §4 is the half that must NOT fail, and it is not a nicety: SCORE ships with no enhanced
 * art, 21 object sprites are legitimately unstaged, and the credits deliberately ask for
 * a file a build tool may not have produced. Every one of those 404s on a perfectly good
 * deploy. If the rule ever ate them, the game would be unplayable in the tiers that are
 * behaving exactly as intended — so this probe would rather fail on §4 than on anything
 * above it.
 */
import { budget, reloadApp, waitFrames, waitRoom, withApp } from './ui-lib.mjs';

/** Fail a glob outright: a transport failure, i.e. what "the connection dropped" does. */
const failing = (p, glob) => p.route(glob, (r) => r.abort('failed'));
/** Answer a glob with a 404: the server saying, authoritatively, "not there". */
const absent = (p, glob) => p.route(glob, (r) => r.fulfill({ status: 404, body: '' }));

/** The failure screen's text, readable even when boot never got as far as `window.__ff`. */
const fatalText = (p) => p.evaluate(() => document.getElementById('fatal-msg')?.textContent ?? '');
const fatalUp = (p) =>
  p.waitForFunction(() => document.getElementById('fatal')?.hidden === false, null, { timeout: budget(8000) });
const noteUp = (p) => p.waitForFunction(() => window.__ff.loadNoteShown(), null, { timeout: budget(8000) });

/**
 * The table. `reach` is what has to happen for the asset to be wanted; rows without one
 * are fetched by boot itself, so a reload is enough.
 *
 * `label` is matched case-insensitively against whatever is supposed to name the asset,
 * and that differs by tier ON PURPOSE: the note names it, the failure SCREEN does not.
 * The screen's one action is Reload whichever file broke, so the name buys the player
 * nothing there — but it still has to exist for a bug report, so it moved to the console
 * and the must-have rows assert it there instead.
 */
const CASES = [
  // ── must have: boot, and nothing is playable until these land ───────────────
  { tier: 'mustHave', label: 'game font', url: '**/data/Intro/Chars.dat' },
  // The four bundled subtitle faces. `FontFace` with a `url()` was a third network door
  // — no retry, no deadline, and a rejection that cannot tell a 404 from a dropped
  // connection — so this used to catch per face and fall back to baked bitmaps.
  { tier: 'mustHave', label: 'subtitle fonts', url: '**/fonts/Mulish.ttf' },
  { tier: 'mustHave', label: 'control panel', url: '**/data/Menu/panel.ffp' },
  { tier: 'mustHave', label: 'world map', url: '**/data/Menu/mapa-0.BMP' },
  { tier: 'mustHave', label: 'world map info panel', url: '**/data/Menu/krokomer.BMP' },
  { tier: 'mustHave', label: 'map name plaques', url: '**/data/Menu/desky*.dat' },
  // 2.4 MB of sound the game used to boot happily without (8.3 before the speech packages
  // were staged as AAC). Each is its own package and its own sentence, which is the point:
  // "sound package index" told a player nothing.
  //
  // `x00` is the one that keeps its 1998 `.ffs` — it is effects rather than speech, and is
  // deliberately not compressed (`isRawPkg`, src/audio/ffs2.ts). The other two are `.ffs2`,
  // and getting that extension wrong here does not fail loudly: the route simply never
  // matches, the game boots fine, and the probe times out waiting for a failure screen.
  { tier: 'mustHave', label: 'sound effects', url: '**/data/Sound/x00.ffs' },
  { tier: 'mustHave', label: 'fish chatter', url: '**/data/Sound/x03.ffs2' },
  { tier: 'mustHave', label: 'death commentary', url: '**/data/Sound/x02.ffs2' },
  // Fetched AFTER boot, deliberately off the critical path — which is exactly why it
  // used to be a `console.warn` nobody would ever read.
  { tier: 'mustHave', label: 'restored 1998 lines', url: '**/restored/restored.ffs2' },
  { tier: 'mustHave', label: 'enhanced fish sprites', url: '**/enhanced/_fish/manifest.json' },
  { tier: 'mustHave', label: 'music', url: '**/data/Music/menu.m4a' },

  // ── must have: a room, fetched up front on the deliberate act of entering it ─
  {
    // 5.32 MB, fetched on ENTERING KUFRIK rather than when the briefcase sequence asks
    // for it. That is the point of the change and the reason this row simply walks into
    // the room: an entry is a place a failure can be survived — the player is on the map,
    // nothing is in progress, Reload costs them nothing — and the middle of a room is not.
    // §5 asserts the other half, that the cutscene then plays with the network dead.
    tier: 'mustHave',
    label: 'briefcase demonstration',
    url: '**/data/Intro/demo.pck',
    reach: (p) => p.evaluate(() => void window.__ff.enterRoomAwait(2).catch(() => {})), // KUFRIK
  },
  {
    tier: 'mustHave',
    label: 'KUFRIK demonstration',
    url: '**/data/Intro/help.cap',
    reach: (p) => p.evaluate(() => void window.__ff.enterRoomAwait(2).catch(() => {})),
  },
  {
    // The leg story page on the path PLAY takes: entering leg 3's last room preloads it,
    // so the win that shows it fetches nothing. The `shouldHave` row further down is the
    // same file reached the other way — the map click on an already-solved leg-final room,
    // which has no entry to have preloaded it. Two tiers for one file, because the rule is
    // about the ACT: a room entry is fatal, a gesture is not.
    tier: 'mustHave',
    label: 'story page for leg 3',
    url: '**/data/Menu/**003.$dv', // either language
    reach: (p) => p.evaluate(() => void window.__ff.enterRoomAwait(37).catch(() => {})), // leg 3, depth 15
  },
  {
    // A manifest-listed sprite, and the row that replaces test-enhanced-partial.mjs.
    // 404 rather than an abort, because "the build is missing a file it promised" is the
    // case that used to be silent — an abort was already loud.
    tier: 'mustHave',
    label: 'enhanced sprite for SCHODY',
    url: '**/enhanced/SCHODY/obj/*.png',
    how: absent,
    reach: async (p) => {
      await p.evaluate(() => window.__ff.setGraphics('enhanced'));
      await p.evaluate(() => void window.__ff.enterRoomAwait(5).catch(() => {})); // SCHODY
    },
  },

  // ── should have: the player asked for this, and would not otherwise know ────
  // Every one is deliberate (a panel opened, a leg finished, a cheat typed) and none is
  // load-bearing for play, so the game keeps running behind the note. Without the note
  // each of these degrades INVISIBLY — an empty credits roll reads as the end of the
  // credits — which is the exact shape the middle tier exists for.
  //
  // The help pages used to head this list, as twenty fetched bitmaps. They are text
  // compiled into the bundle now (`src/data/helpText.ts`), so there is no fetch left to
  // tier: the help cannot arrive late or not at all. Its diagrams are <img> elements and
  // `tools/test-options.mjs` asserts they load.
  {
    tier: 'shouldHave',
    label: 'credits',
    url: '**/data/Menu/CredStat1.webp',
    // Pinned to a non-`ai` tier, because each tier now fetches ONLY its own roll: on
    // `ai` the faithful pair is never requested (the hi-res art is the whole roll), so
    // this row's route would never fire and it would pass having proved nothing.
    reach: async (p) => {
      await p.evaluate(() => window.__ff.setGraphics('enhanced'));
      await p.evaluate(() => void window.__ff.openCredits());
    },
  },
  {
    // The BACKSTOP path, and the only one left that fetches this file: clicking an
    // already-solved leg-final room on the map shows its page before entering the room,
    // so there is no entry to have preloaded it. A gesture, therefore not fatal — the
    // `mustHave` row above is the same file on the path a WIN takes.
    tier: 'shouldHave',
    label: 'story page for leg 3',
    url: '**/data/Menu/**003.$dv', // either language
    reach: (p) => p.evaluate(() => window.__ff.showLegImage(3)),
  },
  {
    // Also the row that would have caught a bug the tier CREATED: `tetrisPending` makes
    // the game modal from the instant the cheat fires, and only the success path used to
    // clear it. At must-have that was invisible (the session ended); at should-have it
    // would have left the player in an empty modal for ever.
    tier: 'shouldHave',
    label: 'minigame',
    url: '**/data/Intro/all.BMP',
    reach: async (p) => {
      for (const ch of 'xtetris') await p.keyboard.press(ch);
    },
    // The note is not the whole claim here. `tetrisPending` makes the game modal from the
    // instant the cheat fires — it freezes the loop and swallows input — and only the
    // SUCCESS path used to clear it, so a failed load left the player in an empty modal
    // with no way out. Asserting the note alone passed happily while that was true.
    also: async (p, expect) =>
      expect(!(await p.evaluate(() => window.__ff.tetrisModal())), 'minigame: the modal came down, so the player is not stranded'),
  },
  {
    // The same asset ABSENT rather than failing, which is the other half of every note:
    // the wording must not blame the connection, and Try again must NOT be offered for a
    // permanent answer, because asking again cannot help.
    tier: 'shouldHave',
    label: 'minigame',
    url: '**/data/Intro/all.BMP',
    how: absent,
    reach: async (p) => {
      for (const ch of 'xtetris') await p.keyboard.press(ch);
    },
    also: async (p, expect) =>
      expect(
        await p.evaluate(() => document.getElementById('load-note-retry')?.hidden === true),
        'minigame (404): Try again is hidden — a permanent answer cannot be retried away',
      ),
  },
];

await withApp(async ({ p, expect, allowed }) => {
  // ── 0. The routes actually bite ─────────────────────────────────────────────
  // A row whose asset is answered from cache would never issue a request, so the route
  // would never fire and the row would pass having proved nothing. Measured once, on a
  // boot asset, because every boot row shares the mechanism.
  let hits = 0;
  await p.route('**/data/Menu/panel.ffp', (r) => {
    hits++;
    return r.abort('failed');
  });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await fatalUp(p);
  expect(hits > 0, 'a reload really refetches a boot asset — the routes are not being answered from cache');
  await p.unroute('**/data/Menu/panel.ffp');

  // ── 1. Every asset class, one row at a time ─────────────────────────────────
  for (const { tier, label, url, reach, also, how = failing } of CASES) {
    await p.unrouteAll({ behavior: 'ignoreErrors' });
    await how(p, url);
    if (reach) {
      // Reached assets need a running game first, so the reload happens BEFORE the route
      // would bite anything — then the route is in force for the thing that wants it.
      await reloadApp(p);
      await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
      await reach(p);
    } else {
      await p.reload({ waitUntil: 'domcontentloaded' });
    }

    let said;
    if (tier === 'mustHave') {
      await fatalUp(p);
      said = await fatalText(p);
      // The screen is GENERIC — its one action is Reload whichever file broke, so naming
      // the file buys the player nothing (see `failAssets`). The name still has to exist
      // somewhere or a bug report cannot say which deploy is broken, so it moved to the
      // log, and this is the assertion that it is really there. Without it the rows below
      // would only be checking that *something* broke.
      const named = allowed.some((t) => t.toLowerCase().includes(label.toLowerCase()));
      expect(named, `${label}: the log names it, even though the screen does not`);
    } else {
      // Named rather than left as a bare `waitForFunction` timeout: the interesting way
      // for this to fail is an asset that was re-tiered DOWN, and "Timeout exceeded" does
      // not say which row or what was expected.
      await noteUp(p).catch(() => {
        throw new Error(`${label}: should-have, but no note ever appeared — was it re-tiered to niceToHave?`);
      });
      said = await p.evaluate(() => window.__ff.loadNoteText());
      // The middle tier DOES name the thing, and that is the whole content of the
      // message: one specific thing is missing while the rest of the game carries on.
      expect(said.toLowerCase().includes(label.toLowerCase()), `${label}: the note names it (“${said}”)`);
      // The whole claim of the middle tier, and the reason it is not just a quieter
      // failure screen: the session is still alive behind the note.
      expect(!(await p.evaluate(() => window.__ff.fatalShown())), `${label}: the session did not end`);
    }
    // Both surfaces still have to tell the two KINDS of failure apart. A 404 that told the
    // player to check their connection would send them to debug their own wifi over a
    // broken deploy, and that is true whether it is said on a screen or in a note.
    expect(
      how === absent
        ? /problem with the game, not with your connection/i.test(said)
        : /check your connection/i.test(said),
      `${label}: the wording matches the kind of failure (“${said}”)`,
    );
    if (also) await also(p, expect);
  }
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // ── 1b. The retry the middle tier promises actually retries ────────────────
  // Every row above proved a note APPEARS. None of them pressed the button on it, and a
  // note whose Try again does nothing is worse than no button: it is the game claiming
  // a recovery it does not have. Mutation-checked — dropping the retry closure passed
  // the whole probe before this section existed.
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  //
  // Carried by the CREDITS, which have the shape this needs: opened deliberately from the
  // map's corner, loaded exactly once, and reopenable without a reload. The help pages
  // used to be the vehicle and are no longer fetched at all — they are text in the bundle
  // now (`src/data/helpText.ts`).
  //
  // On the `enhanced` tier throughout this section: each tier now fetches ONLY its own
  // roll, so the faithful bitmaps this section blocks are simply not requested on `ai`.
  // The note-and-retry surface under test is tier-independent — it is the same
  // `openCredits` catch either way — so the vehicle is pinned rather than the assertion
  // changed. Restored to `ai` at the end, for the sections that follow.
  await p.evaluate(() => window.__ff.setGraphics('enhanced'));
  let credTries = 0;
  await p.route('**/data/Menu/CredStat1.webp', (r) => {
    credTries++;
    return r.abort('failed');
  });
  await p.evaluate(() => void window.__ff.openCredits());
  await noteUp(p);
  expect(
    await p.evaluate(() => document.getElementById('load-note-retry')?.hidden === false),
    'a transient should-have offers Try again',
  );
  const triesBeforeClick = credTries;
  // Repair the route first, so the click has something to succeed at: the strong claim
  // is not "it issued a request" but "the game recovered without a reload".
  await p.unroute('**/data/Menu/CredStat1.webp');
  await p.route('**/data/Menu/CredStat1.webp', (r) => {
    credTries++;
    return r.continue();
  });
  await p.click('#load-note-retry');
  // Waited on the credits actually OPENING, not on the note going away. The button hides
  // the note itself before it re-runs the load, and `openCredits` fetches the scroll strip
  // before it gets to CredStat1 — so "the note is gone" is true several fetches early and
  // says nothing. The overlay is the recovery being claimed.
  await p.waitForFunction(() => window.__ff.mapOverlay() === 'credits', null, { timeout: budget(8000) });
  expect(credTries > triesBeforeClick, `Try again really re-issues the load (${triesBeforeClick} → ${credTries})`);
  expect(!(await p.evaluate(() => window.__ff.loadNoteShown())), 'and the note goes when the load succeeds');
  await p.evaluate(() => window.__ff.closeMapOverlay());
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // 1b'. ...and a retry pressed from somewhere the credits cannot GO must do nothing.
  //
  // The note is a page-level element and outlives the map: the player can give up, walk
  // into a room, and only then press Try again. `openCredits` commits `mapOverlay =
  // 'credits'` and nothing clears that on a screen change, so without its map guard the
  // roll ambushes the player mid-scroll on their next visit to the map — and blocks a room
  // launch while it is up (`mapWillDraw`, roomLaunch.ts). Found by review, on this exact
  // path; it is the rule `showLegImage`'s retry already states in its own comment.
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await p.evaluate(() => window.__ff.setGraphics('enhanced')); // the reload re-pins `ai`
  let credRetries = 0;
  await p.route('**/data/Menu/CredStat1.webp', (r) => r.abort('failed'));
  await p.evaluate(() => void window.__ff.openCredits());
  await noteUp(p);
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await p.route('**/data/Menu/CredStat1.webp', (r) => {
    credRetries++;
    return r.continue();
  });
  await p.evaluate(() => void window.__ff.enterRoomAwait(7).catch(() => {})); // UTES
  await p.waitForFunction(() => window.__ff.screen() === 'room');
  await p.click('#load-note-retry');
  // A non-event, so it is given time to happen. The request counter is the sharp half:
  // the guard refuses BEFORE fetching, so a retry from a room issues nothing at all.
  await p.waitForTimeout(budget(1200));
  expect(credRetries === 0, `a retry from a room does not re-fetch the credits (${credRetries} requests)`);
  expect(
    (await p.evaluate(() => window.__ff.mapOverlay())) !== 'credits',
    'and it does not leave the credits armed over the map',
  );
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // 1c. A note must also come down on a NATURAL retry — the player closing the credits and
  // opening them again — not only via its own button. `hideLoadNote` is scoped by subject
  // for this, and nothing calls the scoped form except the loader that succeeded.
  //
  // Reloaded first, and that is not tidiness: §1b leaves the credits CACHED in `ui.credits`,
  // so without this the reopen below is answered from that cache without a fetch and the
  // section would be testing the cache rather than the retry.
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await p.evaluate(() => window.__ff.setGraphics('enhanced')); // the reload re-pins `ai`
  await p.route('**/data/Menu/CredStat1.webp', (r) => r.abort('failed'));
  await p.evaluate(() => void window.__ff.openCredits());
  await noteUp(p);
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await p.evaluate(() => void window.__ff.openCredits());
  await p.waitForFunction(() => !window.__ff.loadNoteShown(), null, { timeout: budget(8000) });
  expect(true, 'reopening the credits after they succeed clears their own stale note');
  await p.evaluate(() => window.__ff.closeMapOverlay());

  // 1c'. The same guarantee on `ai`, which is the SHIPPED DEFAULT and the one tier where
  // it can break independently: the note is raised by whichever loader ran, and
  // `hideLoadNote` matches its subject EXACTLY. While `ai` also loaded the faithful roll
  // the subjects could not disagree; now each tier loads only its own, so a second
  // subject in the AI loader would leave a stale note sitting on top of a working roll
  // for the rest of the session. Pinning §1c to `enhanced` (which the tier split forced)
  // moved this guarantee off the default tier, so it is asserted here rather than lost.
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await failing(p, '**/enhanced-ai/_credits/**');
  await p.evaluate(() => void window.__ff.openCredits());
  await noteUp(p);
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await p.evaluate(() => void window.__ff.openCredits());
  await p.waitForFunction(() => window.__ff.mapOverlay() === 'credits', null, { timeout: budget(8000) });
  expect(
    !(await p.evaluate(() => window.__ff.loadNoteShown())),
    'the ai credits clear their own stale note too — same subject as the faithful roll',
  );
  await p.evaluate(() => window.__ff.closeMapOverlay());

  // 1d. A second click DURING the load must not start a second load.
  //
  // The overlay is deliberately not armed until the art is in (that hold is what stops
  // the `ai` tier flashing the low-res roll), so `openCredits`'s `mapOverlay` guard is
  // open for the whole wait and every click gets through it. Measured before the guard
  // that fixes it: three clicks, three full fetches — 1.2 MB each on `ai`.
  //
  // It is also the half of the deleted `ui.aiCreditsTried` latch that was not about the
  // draw path: that flag was set synchronously, so it deduplicated concurrent opens too.
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await p.evaluate(() => window.__ff.setGraphics('enhanced')); // the reload re-pins `ai`
  let credLoads = 0;
  // The first request is HELD until the extra clicks have been issued, rather than delayed
  // by a guessed interval: the clicks must land while the load is genuinely in flight, and
  // a timing race would either stop testing that (load finishes first) or trip the app's
  // own ~20s stall deadline and fail for the wrong reason. `budget()` is for waits, not
  // for injected delays — it multiplies by 12, which is how that deadline got hit.
  let releaseRoll = () => {};
  const heldRoll = new Promise((k) => { releaseRoll = k; });
  await p.route('**/data/Menu/CredStat1.webp', async (r) => {
    credLoads++;
    await heldRoll;
    return r.continue();
  });
  await p.evaluate(() => void window.__ff.openCredits());
  // Wait for the request to be intercepted, so the clicks below are certainly concurrent.
  for (let i = 0; credLoads === 0 && i < 100; i++) await p.waitForTimeout(50);
  expect(credLoads === 1, 'the held roll request was intercepted');
  await p.evaluate(() => void window.__ff.openCredits());
  await p.evaluate(() => void window.__ff.openCredits());
  releaseRoll();
  await p.waitForFunction(() => window.__ff.mapOverlay() === 'credits', null, { timeout: budget(8000) });
  expect(credLoads === 1, `three opens during one load fetch the roll once (${credLoads} requests)`);
  await p.evaluate(() => window.__ff.closeMapOverlay());
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await p.evaluate(() => window.__ff.setGraphics('ai')); // back to this probe's default

  // ── 2. Total outage: everything fails, and nothing hangs ────────────────────
  // With every request dead the game must reach its failure screen rather than sitting on
  // a spinner for ever, which is the one failure mode worse than the bug this replaces.
  // Requests here are ABORTED, not stalled: a stalled request is the headers deadline's
  // job and is asserted in `test/assetFetch.test.ts` with an injected deadline, because
  // waiting out the real 20 s in a browser probe would buy the same fact for 20 s.
  // By RESOURCE TYPE, not by extension: the page and its modules have to load or there
  // is no game to fail, and the document itself has no extension to match on.
  const APP = new Set(['document', 'script', 'stylesheet']);
  await p.route('**/*', (r) => (APP.has(r.request().resourceType()) ? r.continue() : r.abort('failed')));
  await p.reload({ waitUntil: 'domcontentloaded' });
  await fatalUp(p);
  expect(true, 'a total outage ends on the failure screen rather than hanging');
  const outage = await fatalText(p);
  expect(outage.trim().length > 0, `and it says something (“${outage}”)`);
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // ── 3. nice to have: the gesture that used to be able to end the session ────
  // The reason this branch exists. The map fetches a room's upscaled name plaque from the
  // DRAW path — opening a room's record panel, or hovering it, is what asks for it — and
  // 140 of them at ×4 would be ~30 MB to hold, so they are fetched and evicted on demand.
  // Under all-or-nothing this gesture was fatal. Here it must be invisible.
  //
  // TWO loaders, broken separately and in this order, because they are in series and the
  // obvious single glob tests only the first: `plaques.json` carries the geometry, and
  // without it `aiPlaqueFor` returns before it ever asks for an image. Breaking both at
  // once therefore leaves `loadAiPlaque` — the actual hover-driven fetch, and the one the
  // bug was about — never called at all.
  //
  // And the negatives are asserted only once the failures have actually LANDED, not a
  // frame after the gesture. That mistake was made here and it let a re-tiering of
  // `loadAiPlaque` to `mustHave` pass this probe: a failure does not exist until ~1.25 s
  // of retries have gone by, so "no failure screen yet" a frame later is not the claim.
  //
  // Waited on the console rather than slept, for two reasons. `budget()` multiplies by
  // 12, so `waitForTimeout(budget(2500))` is a THIRTY SECOND sleep — it is built for
  // upper bounds on waits, not for durations, and using it as one is what made this probe
  // the slowest in the suite. And a log line is the honest condition anyway: every tier
  // logs, `niceToHave` included, so waiting for it proves the loader really ran and
  // really failed instead of assuming it from a timer.
  // The tier is deliberately NOT pinned in these patterns (`\w+`): if a loader is
  // re-tiered this still has to settle, so the assertion that reports it is the one about
  // BEHAVIOUR — "a plaque that will not load does not end the session" — rather than a
  // timeout on a condition that stopped matching.
  const settled = async (re, n) => {
    const before = allowed.filter((t) => re.test(t)).length;
    await p.waitForFunction(() => true); // yield to the page once before polling
    for (let i = 0; i < 200; i++) {
      if (allowed.filter((t) => re.test(t)).length >= before + n) return;
      await p.waitForTimeout(50);
    }
    throw new Error(`waited 10 s and only ${allowed.filter((t) => re.test(t)).length - before} of ${n} ${re} failures were logged`);
  };

  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await p.evaluate(() => window.__ff.setGraphics('ai'));

  /**
   * Open six rooms' record panels, which is what asks for their plaques.
   *
   * Six and not four for headroom: the first room opened never fetches an image (see
   * below), and under a loaded full-suite run the geometry can take a second room to
   * arrive as well. Four left exactly two plaques in the worst case and made this
   * section fail on timing rather than on behaviour.
   */
  const hoverRooms = async (re, n) => {
    for (const num of [3, 5, 7, 9, 11, 13]) {
      await p.evaluate((r) => window.__ff.openMapInfo(r), num);
      await waitFrames(p, 2);
    }
    await settled(re, n);
    return p.evaluate(() => ({
      fatal: window.__ff.fatalShown(),
      note: window.__ff.loadNoteShown(),
      screen: window.__ff.screen(),
      presented: window.__ff.mapPresented(),
    }));
  };

  // 3a. The plaque IMAGES fail; the geometry loads, so every hovered room really does
  //     issue a fetch. Four different rooms means four different URLs, so the per-URL
  //     cooldown is not what is keeping the session alive here.
  const plaqueHits = new Map();
  const countPlaques = (r) => {
    const f = r.url().split('/').pop();
    if (r.url().includes('_desky') && f.endsWith('.webp')) plaqueHits.set(f, (plaqueHits.get(f) ?? 0) + 1);
  };
  p.on('request', countPlaques);
  await failing(p, '**/enhanced-ai/_desky/*.webp');
  // Three plaque images, not four: the first room opened has no geometry yet.
  const images = await hoverRooms(/asset failed \(\w+\): an AI map name plaque/, 3);
  p.off('request', countPlaques);
  expect(!images.fatal, 'a plaque that will not load does not end the session — THE bug this file guards');
  expect(!images.note, 'and does not interrupt with a note either: it is nice-to-have, not should-have');
  expect(images.screen === 'map' && images.presented, 'and the map is still there, and still the map');
  // The FIRST room opened never fetches an image: `aiPlaqueFor` returns as soon as it
  // finds no geometry, having kicked `plaques.json` off. So the count is always short of
  // the rooms opened, and asserting one per room would be asserting a bug. This is here so the section above
  // cannot pass by never asking for a plaque at all — which is exactly how an earlier
  // version of it passed with `loadAiPlaque` marked `mustHave`.
  expect(plaqueHits.size >= 3, `the plaques really were asked for (${[...plaqueHits.keys()].join(', ') || 'none'})`);
  // No assertion here on how OFTEN a dead plaque is re-requested, deliberately. The
  // per-URL cooldown in assetFetch.ts is real but small, because the in-flight guard in
  // `loadAiPlaque` already coalesces the gestures: measured with the cooldown disabled,
  // twenty alternating panel opens over a second produced two requests, not twenty. A
  // probe cannot separate the two here, so the cooldown is proved in
  // `test/assetFetch.test.ts` on an injected clock instead, and this comment exists so
  // the assertion that cannot work is not written a second time.
  await p.evaluate(() => window.__ff.closeMapInfo());
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // 3b. The GEOMETRY fails, which is the same gesture one step earlier.
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await failing(p, '**/enhanced-ai/_desky/plaques.json');
  await p.evaluate(() => window.__ff.setGraphics('ai'));
  const geom = await hoverRooms(/asset failed \(\w+\): the AI map name plaques/, 1);
  expect(!geom.fatal, 'nor does the plaque GEOMETRY failing, which is the same gesture one step earlier');
  expect(!geom.note && geom.screen === 'map' && geom.presented, 'and it too passes without a word');
  await p.evaluate(() => window.__ff.closeMapInfo());
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // 3b. The launch parchment, the other nice-to-have: the overlay fallback already exists
  //     for the window before boot decodes it, so a player who never gets the parchment
  //     sees what the first seconds of every session look like. It is also the one
  //     nice-to-have that is AWAITED by boot, which is the case where the tier alone is
  //     not enough — the loader has to swallow its own failure or boot goes down with it.
  await failing(p, '**/data/Menu/loading.BMP');
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  const parch = await p.evaluate(() => ({ fatal: window.__ff.fatalShown(), note: window.__ff.loadNoteShown() }));
  expect(!parch.fatal && !parch.note, 'a missing launch parchment does not stop, or interrupt, anyone');
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // ── 4. The exception: absence BY DESIGN is still silent ─────────────────────
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());

  // 4a. The credits ask for a strip a build tool may not have produced, and fall back to
  //     the one that always ships. This 404 is the code ASKING which build it is on.
  //     On `enhanced`, because the port card belongs to the FAITHFUL roll and each tier
  //     now fetches only its own — on `ai` this 404 never happens.
  await p.evaluate(() => window.__ff.setGraphics('enhanced'));
  await absent(p, '**/data/Menu/CredMov_port.webp');
  await p.evaluate(() => void window.__ff.openCredits());
  await p.waitForFunction(() => window.__ff.creditLength() > 0, null, { timeout: budget(6000) });
  expect(!(await p.evaluate(() => window.__ff.fatalShown())), 'a 404 on the port credits strip is not a failure');
  expect(!(await p.evaluate(() => window.__ff.loadNoteShown())), 'and is not worth a note either');
  // The EXACT height of `CredMov.BMP`, not just "more than nothing". Both strips ship as
  // lossless WebP now (tools/build-credits-webp.py) and the roll's settle point and
  // auto-close are derived from `delka`, so a strip that decoded to the wrong size — or
  // the port card silently answering here — would still pass a `> 0` check while rolling
  // the wrong length. This is also the cheapest place the WebP decode is proved at all:
  // `creditsAsset.ts` throws on any colour outside the palette, so a browser that decoded
  // these differently would fail the fetch above rather than reach this line.
  expect(
    (await p.evaluate(() => window.__ff.creditLength())) === 2921,
    'the credits roll on the fallback strip, at its own full length',
  );
  await p.evaluate(() => window.__ff.closeMapOverlay());
  await p.evaluate(() => window.__ff.setGraphics('ai')); // back to this probe's default
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // 4b. A room with no AI art at all still plays, one tier down, silently. This is the
  //     case that would make the game unplayable if the rule were applied without it:
  //     SCORE ships no enhanced art, CHODBA and WIN draw classic backgrounds by design.
  await absent(p, '**/enhanced-ai/SCHODY/**');
  await p.evaluate(() => window.__ff.setGraphics('ai'));
  await p.evaluate(() => void window.__ff.enterRoomAwait(5).catch(() => {}));
  await waitRoom(p, 0);
  await waitFrames(p, 3);
  const staged = await p.evaluate(() => ({
    fatal: window.__ff.fatalShown(),
    note: window.__ff.loadNoteShown(),
    screen: window.__ff.screen(),
  }));
  expect(!staged.fatal, 'a room that ships no AI art is not a failure — it is the tier working');
  expect(!staged.note, 'and it is not a note either: nothing the player asked for was lost');
  expect(staged.screen === 'room', 'and the room is playable, a tier down');
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // Every one of those failures is SUPPOSED to be logged, and `allowErrors` only lets
  // them through — this is the assertion that they happened. A probe whose provocation
  // silently stopped working would otherwise pass on an unbroken game. The nice-to-have
  // rows are logged too: silent to the PLAYER never means silent to the console, because
  // a tier that left no trace would be indistinguishable from a loader nobody called.
  expect(allowed.length >= CASES.length, `every provoked failure was reported (${allowed.length} logged)`);

  // ── 5. The promise itself: a room that is on screen cannot be taken away ────
  // Every row above tests what happens when an asset does NOT arrive. This tests the
  // thing the rows are FOR, and it is the one claim nothing else here makes: once a room
  // has been handed the stage, the connection can drop and the room still plays to the
  // end. KUFRIK is the hardest case in the game — 5.32 MB of cutscene plus a 1.11 MB
  // music track it used to fetch when the briefcase opened — so if it holds here it holds
  // everywhere.
  //
  // Deliberately not a route on one glob: EVERYTHING non-app is killed after the entry,
  // so the assertion is not "the file we thought of is cached" but "no fetch of any kind
  // is needed". A preload that missed one of the five files fails this and passes §1.
  await p.unrouteAll({ behavior: 'ignoreErrors' });
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());

  // 5a. The entry WAITS. Stalled, not aborted: a failure would be caught by §1's rows, and
  // what is under test here is the hold, which only a load that is still in flight can
  // show. Without it the room is handed over with 4.92 MB outstanding and the player walks
  // around a live room that the connection can still take away — every other assertion in
  // this file passes in that state, because the failure is still fatal when it lands.
  let release = () => {};
  const stalled = new Promise((r) => {
    release = () => r(undefined);
  });
  await p.route('**/data/Intro/demo.pck', async (r) => {
    await stalled;
    return r.continue();
  });
  await p.evaluate(() => void window.__ff.enterRoomAwait(2));
  await p.waitForFunction(() => window.__ff.roomPreloadPending(), null, { timeout: budget(8000) });
  await waitFrames(p, 3);
  expect(
    (await p.evaluate(() => window.__ff.screen())) !== 'room',
    'the room is NOT handed over while its cutscene is still downloading',
  );
  release();
  await waitRoom(p, 0);
  await p.waitForFunction(() => window.__ff.screen() === 'room', null, { timeout: budget(15000) });
  expect(true, '…and is handed over once it lands');
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // 5b. Now kill everything and play the room out.
  //
  // The kill waits for the page to go QUIET first, and that is not politeness. This section
  // aborts every request there is, so anything still in flight for a reason of its own gets
  // aborted too — and one of those is `mustHave` from a draw path: the `ai` control panel
  // (`ensureAiPanel`, 1.87 MB, once a session) is fetched when the panel is first drawn, so
  // whether it had landed before the kill decided whether this section passed. It failed
  // roughly one run in two, blaming KUFRIK for somebody else's download. Waiting for zero
  // outstanding requests makes the claim the one in the sentence: what KUFRIK ITSELF asks
  // for after this point.
  const before5b = allowed.length;
  const APP5 = new Set(['document', 'script', 'stylesheet']);
  await p.route('**/*', (r) =>
    // The `ai` control panel is let through, and that exemption is the section's one
    // caveat. `ensureAiPanel` (1.87 MB) is `mustHave` and fetched LAZILY from the first
    // draw of the panel in a session, so killing it here ends the session — and blames
    // KUFRIK for a download that is not KUFRIK's. It is a mid-play `mustHave` of its own,
    // deliberately so (see the `panelAi.ts` note in the must-have census), and it is
    // OUTSIDE what this change closed. Waiting for it instead of exempting it was tried
    // and is not stable: it loads on the map on a fast machine and in the room on a slow
    // one, so a probe cannot tell "already in" from "not yet started".
    APP5.has(r.request().resourceType()) || r.request().url().includes('/_panel/') ? r.continue() : r.abort('failed'),
  );
  await p.evaluate(() => window.__ff.startCutscene());
  await p.waitForFunction(() => window.__ff.cutsceneActive(), null, { timeout: budget(8000) }).catch(() => {
    throw new Error('the briefcase cutscene did not start with the network dead — something is still fetched mid-play');
  });
  // The tutorial recording is the second half of KUFRIK's mid-play fetching, and it is
  // now started synchronously — so `loading` must never be TRUE, not merely become false.
  // Read in the SAME evaluate as the call for that reason: split across two round-trips,
  // the microtask that ends an async load has already run by the time the state is read,
  // and the assertion passes just as happily on the path that fetched.
  await p.evaluate(() => window.__ff.skipCutscene());
  const demo = await p.evaluate(() => {
    window.__ff.forceShowmode();
    return window.__ff.showmodeState();
  });
  expect(demo.active && !demo.loading, 'the tutorial demonstration starts from the recording already in hand');
  // Only NOW is the absence of a failure screen a claim. A dead request is not a failure
  // until ~1.25 s of retries have gone by, so asserting a frame after the gesture asserts
  // nothing — the mistake this suite has already written down once, and which hid
  // KUFRIK's 1.11 MB music track from an earlier version of this section.
  await p.waitForTimeout(budget(250));
  const survived = !(await p.evaluate(() => window.__ff.fatalShown()));
  // Names the asset when it fails. "The session ended" is not a diagnosis: the whole point
  // of this section is WHICH file was still being fetched, and the log is where that lives.
  // Names the asset when it fails. "The session ended" is not a diagnosis: the whole point
  // of this section is WHICH file was still being fetched, and the log is where that lives.
  const blame = survived ? '' : ` — ${allowed.slice(before5b).join(' | ')}`;
  expect(survived, `and neither the cutscene nor the demonstration ended the session — nothing was fetched${blame}`);
  await p.unrouteAll({ behavior: 'ignoreErrors' });

  // ── 6. ZAVER is WARMED, and the warm cannot hurt anybody ────────────────────
  // The third mid-play fetch, and the one that is deliberately not held for: entering the
  // last leg-final room left unsolved starts ZAVER's ~3.7 MB in the background, so the
  // finale does not stall one dismissal after the last story page. See roomPreload.ts for
  // why a warm and not a hold.
  //
  // Both halves are asserted, because either alone would be worth little: that it really
  // happens (a warm nobody triggers is dead code), and that it is at a tier that CANNOT
  // end the entry — which is why the globs are broken rather than left to succeed. A warm
  // wired at `mustHave` would pass the first claim and fail the second.
  await reloadApp(p);
  await p.waitForFunction(() => window.__ff.screen() === 'map' && window.__ff.mapPresented());
  await p.evaluate(() => {
    for (let n = 1; n <= 70; n++) window.__ff.markSolved(n);
  });
  const warmed = new Set();
  // Its MUSIC as well as its own three files: `rybky04` is 1.11 MB of ZAVER's ~4.8 MB, so
  // a warm that left it out would leave the finale stalling on the largest file it needs
  // and still satisfy a count of three.
  await p.route('**/data/{Sound,Graphic,Title}/071.*', (r) => {
    warmed.add('room');
    return r.abort('failed');
  });
  await p.route('**/data/Music/rybky04.m4a', (r) => {
    warmed.add('music');
    return r.abort('failed');
  });
  await p.evaluate(() => window.__ff.enterRoomAwait(70)); // leg 8's last room: the win finishes the game
  await waitRoom(p, 0);
  for (let i = 0; i < 200 && warmed.size < 2; i++) await p.waitForTimeout(50);
  expect(warmed.has('room') && warmed.has('music'), `entering the last unsolved leg-final room warms ZAVER (${[...warmed].join(', ') || 'nothing'} asked for)`);
  const finale = await p.evaluate(() => ({ fatal: window.__ff.fatalShown(), screen: window.__ff.screen() }));
  expect(!finale.fatal, 'and a warm that fails outright does not end the session — it is nice-to-have');
  expect(finale.screen === 'room', 'nor does it hold the room it was started from');
  await p.unrouteAll({ behavior: 'ignoreErrors' });
},
  // Every row here provokes a load the game is SUPPOSED to complain about: the browser
  // logs the dead request, and the app logs the asset error on its way to its surface.
  // Asserted rather than ignored — see the last expectation in the body.
  {
    graphics: 'ai',
    allowErrors:
      /asset failed|art failed|room entry failed|\[art\]|Failed to load resource|net::ERR|ERR_FAILED|404|Failed to fetch|boot failed|network error|returned HTTP|PE:|parchment/,
  },
);
