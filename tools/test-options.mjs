/**
 * UI test: the control-panel Options sub-panel (Uovl.pas o_options). Covers the
 * scroll open/close state machine, the three volume sliders, the subtitle
 * cz/en/off buttons, the port's voice cz/en buttons, the help overlay, and
 * cross-reload persistence.
 */
import { reloadApp, selectRoom, tickSleep, withApp } from './ui-lib.mjs';
import { checkDeviceLanguageDefaults } from './ui-device-language.mjs';

await withApp(async ({ p, expect }) => {
  expect((await p.evaluate(() => window.__ff.subtitleMode())) === 'en', 'English subtitles by default');
  expect((await p.evaluate(() => window.__ff.titDef())) === 'en', 'titles and help default to English too');
  await selectRoom(p, 7); // enter UTES
  await p.waitForFunction(() => window.__ff && window.__ff.hasPanel && window.__ff.hasPanel());
  await tickSleep(p, 3);

  // Starts on the normal panel (o_normal).
  expect((await p.evaluate(() => window.__ff.panelOstav())) === 0, 'starts in o_normal');
  expect((await p.evaluate(() => window.__ff.optionsOpen())) === false, 'options closed initially');

  // Click the corner button -> scrolls up to the options sub-panel.
  await p.evaluate(() => window.__ff.panelAction(16));
  await p.waitForFunction(() => window.__ff.optionsOpen());
  expect(true, 'corner button scrolls to options (o_options)');

  // Volume sliders: a click at the right edge maxes the index, left edge zeroes it.
  await p.evaluate(() => window.__ff.panelAction(17, 141)); // sound slider, far right
  expect((await p.evaluate(() => window.__ff.volumes().effect)) === 12, 'sound slider -> 12 at x=141');
  await p.evaluate(() => window.__ff.panelAction(17, 12)); // sound slider, far left
  expect((await p.evaluate(() => window.__ff.volumes().effect)) === 0, 'sound slider -> 0 at x=12');
  await p.evaluate(() => window.__ff.panelAction(18, 82)); // voices slider mid
  expect((await p.evaluate(() => window.__ff.volumes().voice)) === 7, 'voices slider -> 7 at x=82');
  await p.evaluate(() => window.__ff.panelAction(19, 141)); // music slider far right
  expect((await p.evaluate(() => window.__ff.volumes().music)) === 12, 'music slider -> 12');
  // The slider index is mapped back to the original's 0..64 music_volume for room
  // scripts (VES's quiet-music easter egg reads it — URoom.pas:12190).
  expect(
    (await p.evaluate(() => window.__ff.scriptMusicVolume())) === 64,
    'music_volume tracks the slider (index 12 -> Volumes[12] = 64)',
  );
  await p.evaluate(() => window.__ff.panelAction(19, 72)); // music slider -> index 6
  expect(
    (await p.evaluate(() => window.__ff.scriptMusicVolume())) === 11,
    'music_volume follows a drag down (index 6 -> Volumes[6] = 11)',
  );
  await p.evaluate(() => window.__ff.panelAction(19, 141)); // restore for the persistence check

  // Subtitle buttons switch / turn off subtitles (obltitcz/eng/no).
  await p.evaluate(() => window.__ff.panelAction(22)); // off
  expect((await p.evaluate(() => window.__ff.subtitleMode())) === 'off', 'subtitles OFF');
  expect((await p.evaluate(() => window.__ff.titDef())) === 'en', 'turning subtitles off retains English');
  await p.evaluate(() => window.__ff.panelAction(20)); // czech
  expect((await p.evaluate(() => window.__ff.subtitleMode())) === 'cz', 'subtitles CZ');
  await p.evaluate(() => window.__ff.panelAction(21)); // english
  expect((await p.evaluate(() => window.__ff.subtitleMode())) === 'en', 'subtitles EN');
  expect((await p.evaluate(() => window.__ff.titDef())) === 'en', 'tit_def follows last cz/en choice');

  // The port's VOICES row (hud.ts OPTIONS_LAYOUT moves SUBTITLES and HELP to make room).
  for (const [name, x, y, want] of [
    ['subtitles cz', 28, 246, 20], ['subtitles off', 124, 246, 22], ['voices cz', 28, 321, 25],
    ['voices en', 75, 321, 26], ['no voices off', 124, 321, 0], ['help', 56, 359, 23],
  ]) {
    const got = await p.evaluate(({ x, y }) => window.__ff.panelHit(x, y), { x, y });
    expect(got === want, `options hit ${name} @(${x},${y}) = ${got} (want ${want})`);
  }
  expect((await p.evaluate(() => window.__ff.voiceMode())) === 'cz', 'Czech voices, as the probe harness pins them');
  // The English packages are built at deploy (npm run build:voices-en), so a dev tree may not
  // have them; the dev server answers a missing one with index.html, hence the magic check.
  const englishBuilt = await p.evaluate(async () => {
    const b = new Uint8Array(await (await fetch('/data/Sound/en/x00.ffs2')).arrayBuffer());
    return String.fromCharCode(...b.subarray(0, 4)) === 'FFS2';
  });
  const cheers = () => p.evaluate(() => window.__ff.soundPkgSize('x00-en'));
  // The room's own line, timed by the package that is in: English lengths are patched in.
  const otresy = () => p.evaluate(() => window.__ff.lineSeconds('uts-m-otresy'));
  const czSeconds = await otresy();
  expect((await cheers()) === 0, 'Czech voices: no English exit cheers at boot');
  await p.evaluate(() => window.__ff.panelAction(26)); // voices: english
  await p.evaluate(() => window.__ff.voicesSwitched());
  expect((await p.evaluate(() => window.__ff.voiceMode())) === 'en', 'voices EN');
  const enSeconds = await otresy();
  if (englishBuilt) {
    expect((await cheers()) > 0, 'English voices: the English exit cheers are in without a reload');
    expect(enSeconds > 0 && enSeconds !== czSeconds, `English voices: the room's own voices are reloaded at once (${czSeconds.toFixed(2)} s -> ${enSeconds.toFixed(2)} s)`);
  } else expect(true, 'English voice packages not built here: their reload is not checked (npm run build:voices-en)');
  await p.evaluate(() => window.__ff.panelAction(25)); // voices: czech
  await p.evaluate(() => window.__ff.voicesSwitched());
  expect((await p.evaluate(() => window.__ff.voiceMode())) === 'cz', 'voices CZ');
  expect((await cheers()) === 0, 'Czech voices: the English exit cheers are dropped at once');
  expect((await otresy()) === czSeconds, 'Czech voices: and the room\'s Czech is back');
  await p.evaluate(() => window.__ff.panelAction(26)); // english, to check it persists
  await p.evaluate(() => window.__ff.voicesSwitched());

  // Help button opens the help overlay; pages load; arrows page; a key closes it.
  await p.evaluate(() => window.__ff.panelAction(23));
  expect((await p.evaluate(() => window.__ff.helpOpen())) === true, 'help overlay opens');
  await p.waitForFunction(() => window.__ff.helpPageCount() > 0);
  const pages = await p.evaluate(() => window.__ff.helpPageCount());
  expect(pages === 10, `help has 10 pages (got ${pages})`);
  expect((await p.evaluate(() => window.__ff.helpPage())) === 0, 'help starts on page 0');
  await p.keyboard.press('ArrowRight');
  expect((await p.evaluate(() => window.__ff.helpPage())) === 1, 'ArrowRight advances the help page');
  await p.keyboard.press('ArrowLeft');
  expect((await p.evaluate(() => window.__ff.helpPage())) === 0, 'ArrowLeft goes back');

  // The pages are TEXT now (src/data/helpText.ts rendered by src/app/helpDom.ts), not the
  // twenty bitmaps the original blitted. Two things that used to be guaranteed by the
  // medium have to be asserted instead:
  //
  //  - **It fits.** The page box is the original's fixed 640x480, but the line breaks
  //    inside it are the browser's, so a font-metric difference — a platform without the
  //    bundled Mulish, a future edit to the transcription — could push the last paragraph
  //    out of a page that has `overflow: hidden`. Nothing else would notice.
  //  - **The diagrams arrive.** Twelve cropped PNGs under `public/help/`, shared by both
  //    languages. A renamed or unstaged file shows as nothing at all, since a broken <img>
  //    in a pointer-transparent overlay is silent.
  //
  // Swept here rather than in a probe of its own: this one already has the help open, and
  // a new probe would pay the browser launch again (AGENTS.md).
  for (const lang of ['cz', 'en']) {
    await p.evaluate((l) => window.__ff.setLang(l), lang);
    for (let i = 0; i < 10; i++) {
      // The game clock is frozen behind the help, so `tickSleep` cannot be the wait here.
      // The rendered page announces itself instead: helpDom sets `aria-label` to
      // "<tab> (n/10)" as it builds. Matched on the LANGUAGE too, via the `lang` attribute
      // helpDom sets beside it — the page NUMBER is the same in both languages, so a
      // predicate that only checked "(1/10)" was already true against the previous
      // language's page and resolved before the render loop had rebuilt anything.
      // The images have to be waited for separately: they are fetched when the page is
      // built, so on a cold cache the first pass through the diagram pages arrives first.
      const tag = lang === 'cz' ? 'cs' : 'en';
      await p.waitForFunction(
        ({ n, tag }) => {
          const el = document.getElementById('help-page');
          if (el?.lang !== tag) return false;
          if (!(el.getAttribute('aria-label') ?? '').includes(`(${n}/10)`)) return false;
          return [...el.querySelectorAll('img')].every((i) => i.complete);
        },
        { n: i + 1, tag },
      );
      const m = await p.evaluate(() => {
        const el = document.getElementById('help-page');
        const doc = el.firstElementChild;
        const imgs = [...el.querySelectorAll('img')];
        return {
          page: window.__ff.helpPage(),
          box: el.clientHeight,
          content: doc ? doc.offsetHeight : -1,
          imgs: imgs.length,
          broken: imgs.filter((i) => !i.complete || i.naturalWidth === 0).length,
          empty: (doc?.textContent ?? '').trim().length < 20,
        };
      });
      expect(m.content > 0 && m.content <= m.box, `${lang} help page ${m.page} fits its box (${m.content}/${m.box})`);
      expect(!m.empty, `${lang} help page ${m.page} has text`);
      expect(m.broken === 0, `${lang} help page ${m.page}: ${m.broken} of ${m.imgs} diagrams failed to load`);
      await p.keyboard.press('ArrowRight');
    }
    expect((await p.evaluate(() => window.__ff.helpPage())) === 0, `${lang} paging wraps back to page 0`);
  }
  await p.evaluate(() => window.__ff.panelAction(21)); // back to EN for the assertions below

  // The panel is hidden while help is up, and the close button is the way back.
  //
  // The help page is drawn at its own unscaled size and the stage box hugs its content
  // (app/loadingUi.ts), so a panel left visible slid a long way sideways the moment help
  // opened — measured 541px at 2048x1017. It is hidden instead, which takes away the only
  // discoverable way out (Help.pas closes on any key or a right-click, neither of which
  // announces itself), so the button is a deliberate addition. Both halves are asserted
  // here because either one alone is a trap.
  const helpLayout = await p.evaluate(() => {
    const pc = document.getElementById('panelcol');
    const hc = document.getElementById('help-close');
    const cv = document.getElementById('screen').getBoundingClientRect();
    const hr = hc.getBoundingClientRect();
    return {
      panelShown: getComputedStyle(pc).display !== 'none',
      btnShown: !hc.hidden,
      btnInsidePage: hr.left >= cv.left && hr.top >= cv.top && hr.right <= cv.right && hr.bottom <= cv.bottom,
    };
  });
  expect(!helpLayout.panelShown, 'the control panel is hidden while help is open');
  expect(helpLayout.btnShown, 'the help close button is shown while help is open');
  expect(helpLayout.btnInsidePage, 'the help close button sits inside the help page');
  // The game freezes behind the pages. The original's help did NOT freeze it
  // (ToggleHelp calls FHelp.Show, Uovl.pas:252 — non-modal, and its window left the
  // game visible beside it), but this port draws help over the whole play area, so a
  // running game would advance scripts and speak idle chatter unseen — with its
  // subtitles suppressed, at that, since renderLoop clears those layers while help is
  // up. Deliberate deviation; asserted so it cannot lapse back.
  const tickBefore = await p.evaluate(() => window.__ff.count());
  await new Promise((r) => setTimeout(r, 700)); // ~8 logic ticks at 80ms
  const tickAfter = await p.evaluate(() => window.__ff.count());
  expect(
    tickAfter === tickBefore,
    `the game clock is frozen while help is open (${tickBefore} -> ${tickAfter})`,
  );
  await p.click('#help-close');
  expect((await p.evaluate(() => window.__ff.helpOpen())) === false, 'the close button closes help');
  const tickResumed = await p.evaluate(() => window.__ff.count());
  await new Promise((r) => setTimeout(r, 700));
  expect(
    (await p.evaluate(() => window.__ff.count())) > tickResumed,
    'the game clock runs again once help is closed',
  );
  await p.waitForFunction(() => getComputedStyle(document.getElementById('panelcol')).display !== 'none');
  expect(
    await p.evaluate(() => document.getElementById('help-close').hidden),
    'the close button goes away with the help page',
  );

  await p.evaluate(() => window.__ff.panelAction(23));
  await p.keyboard.press('Escape');
  expect((await p.evaluate(() => window.__ff.helpOpen())) === false, 'a key closes help');

  // Corner button again -> scrolls back down to the normal panel.
  await p.evaluate(() => window.__ff.panelAction(16));
  await p.waitForFunction(() => window.__ff.panelOstav() === 0);
  expect(true, 'corner button scrolls back to o_normal');

  // Persistence: settings survive a reload.
  await p.evaluate(() => window.__ff.panelAction ? window.__ff.toggleOptions() : null);
  await reloadApp(p);
  await selectRoom(p, 7);
  await p.waitForFunction(() => window.__ff && window.__ff.hasPanel && window.__ff.hasPanel());
  const v = await p.evaluate(() => window.__ff.volumes());
  expect(v.effect === 0 && v.voice === 7 && v.music === 12, `volumes persisted (${JSON.stringify(v)})`);
  expect((await p.evaluate(() => window.__ff.subtitleMode())) === 'en', 'subtitle mode persisted');
  expect((await p.evaluate(() => window.__ff.voiceMode())) === 'en', 'voice language persisted');

  // On the world map, the Options overlay floats centred over the map. Opening Help
  // from it must CLOSE the Options overlay first (it would otherwise render on top of
  // the full-screen help pages, hiding them). Faithful analogue of the original where
  // FHelp shows as its own top-level window over the panel.
  await p.evaluate(() => window.__ff.showMap());
  await p.waitForFunction(() => window.__ff.screen() === 'map');
  await p.evaluate(() => window.__ff.openMapOptions());
  expect((await p.evaluate(() => window.__ff.mapOverlay())) === 'options', 'map Options overlay opens');
  expect((await p.evaluate(() => window.__ff.optionsOpen())) === true, 'panel is on the options face over the map');

  await p.evaluate(() => window.__ff.panelAction(23)); // help button (oblhelp)
  expect((await p.evaluate(() => window.__ff.helpOpen())) === true, 'help overlay opens from the map Options panel');
  expect(
    (await p.evaluate(() => window.__ff.mapOverlay())) === 'none',
    'opening Help closes the map Options overlay (no longer drawn over Help)',
  );
  await p.keyboard.press('Escape');
  expect((await p.evaluate(() => window.__ff.helpOpen())) === false, 'a key closes help');
  expect(
    (await p.evaluate(() => window.__ff.screen())) === 'map',
    'closing Help returns to the plain map (Options was closed)',
  );
  await checkDeviceLanguageDefaults(p, expect);
});
