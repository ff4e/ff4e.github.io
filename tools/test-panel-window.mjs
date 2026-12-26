/**
 * UI probe: the desktop app's two windows (src/app/panelWindow.ts), and the room window kept
 * at the content's shape (src/app/windowFit.ts), and the corner toggle that hides the panel
 * when it is inside the room window (src/app/panelToggle.ts). And the map's EXIT corner, which
 * is a button only here (`liveMapCorner`, src/app/mapCorners.ts).
 *
 * The desktop shell (desktop/) is not in the browser, so this stands in for it: an init
 * script puts a fake `window.ff4eDesktop` on the page before boot, records what the game
 * asks of the shell, and lets the probe send the shell's events. Everything on the game's
 * side is real — the column really moves into a `window.open` popup, keys typed there
 * really drive the fish, and the room is really laid out without the panel beside it.
 *
 * What it cannot see is the shell itself (the OS windows, the menu, the close that
 * hides): `desktop/README.md` says how that was checked.
 */
import { exitLabel, reloadApp, selectRoom, tickSleep, waitFrames, withApp } from './ui-lib.mjs';

await withApp(
  async ({ p, expect }) => {
    const emit = (ev) => p.evaluate((e) => window.__desk.emit(e), ev);
    const visible = () => p.evaluate(() => window.__desk.visible);
    const colHome = () => p.evaluate(() => document.getElementById('panelcol') !== null);
    const roomW = () => p.evaluate(() => window.__ff.roomGeom()?.cssW ?? 0);

    // The desktop app can quit, so the map has its EXIT label, and it lights and works.
    await p.waitForFunction(() => window.__ff.mapPresented());
    expect((await exitLabel(p)) === 'dark', `the map shows the EXIT label (${await exitLabel(p)})`);
    const map = await p.locator('#screen').boundingBox();
    const exitAt = [map.x + map.width * 0.97, map.y + map.height * 0.04];
    await p.mouse.move(...exitAt);
    await p.waitForFunction(() => window.__ff.mapHover() === 'exit');
    await waitFrames(p, 2);
    expect((await exitLabel(p)) === 'lit', `hovering the corner lights it (${await exitLabel(p)})`);
    expect((await p.evaluate(() => window.__desk.quits)) === 0, 'hovering does not quit');
    await p.mouse.click(...exitAt);
    expect((await p.evaluate(() => window.__desk.quits)) === 1, 'clicking it asks the shell to quit');

    const popupP = p.context().waitForEvent('page');
    await selectRoom(p, 7, 3);
    const popup = await popupP;
    await tickSleep(p, 2);
    expect(!(await colHome()), 'in a room the panel column leaves the page');
    expect(await popup.evaluate(() => document.getElementById('panel')?.tagName === 'CANVAS'), '...and is in the panel window');
    expect((await visible()) === true, 'the game asks the shell to show the panel window');
    const css = await popup.evaluate(() => {
      const c = document.getElementById('panel');
      const r = c.getBoundingClientRect();
      return { w: c.clientWidth, h: c.clientHeight, iw: innerWidth, ih: innerHeight, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    expect(Math.abs(css.w / css.h - 155 / 395) < 0.02 && (css.w === css.iw || css.h === css.ih), `the panel fills its window at its shape (${JSON.stringify(css)})`);
    const detachedW = await roomW();

    // The window is kept at the room's shape (windowFit.ts), so the room fills the page.
    const g = await p.evaluate(() => ({ ...window.__ff.roomGeom(), iw: innerWidth, ih: innerHeight }));
    const sent = await p.evaluate(() => window.__desk.content);
    expect(sent?.w === g.nativeW && sent?.h === g.nativeH, `the shell is told the room's size (${JSON.stringify(sent)})`);
    expect(Math.abs(g.cssW - g.iw) <= 1 || Math.abs(g.cssH - g.ih) <= 1, `the room fills the page on one axis (${Math.round(g.cssW)}x${Math.round(g.cssH)} in ${g.iw}x${g.ih})`);

    // The panel window's keys are the room's keys.
    const before = await p.evaluate(() => window.__ff.posHash());
    await popup.keyboard.down('ArrowLeft');
    await tickSleep(p, 6);
    await popup.keyboard.up('ArrowLeft');
    await tickSleep(p, 3);
    expect(before !== (await p.evaluate(() => window.__ff.posHash())), 'a key typed in the panel window moves the fish');

    // The panel's own pointer handlers still answer, in the other window.
    await popup.mouse.click(css.cx, css.cy, { button: 'right' });
    await p.waitForFunction(() => window.__ff.optionsOpen());
    expect(true, 'a right-click in the panel window opens Options');
    await popup.mouse.click(css.cx, css.cy, { button: 'right' });
    await p.waitForFunction(() => window.__ff.panelOstav() === 0);

    // Closed by the player: hidden until the menu or the next room.
    await emit({ type: 'closed' });
    await tickSleep(p, 1);
    expect((await visible()) === false, 'a closed panel window stays hidden');
    await emit({ type: 'show' });
    await tickSleep(p, 1);
    expect((await visible()) === true, '"Show Control Panel" brings it back');
    // Help freezes the game clock, so these wait on the answer rather than on ticks.
    await p.evaluate(() => window.__ff.openHelp());
    await p.waitForFunction(() => window.__desk.visible === false);
    expect(true, 'hidden while the help pages are up');
    await p.evaluate(() => window.__ff.closeHelp());
    await p.waitForFunction(() => window.__desk.visible === true);
    expect(true, '...and back when they close');

    await emit({ type: 'closed' });
    await p.evaluate(() => window.__ff.showMap());
    await p.waitForFunction(() => window.__ff.screen() === 'map' && document.getElementById('panelcol') !== null);
    expect(true, 'on the map the column is back in the page');
    await p.waitForFunction(() => window.__desk.content?.w === 640 && window.__desk.content?.h === 480);
    expect(true, 'on the map the shell is told the map\'s size');
    await selectRoom(p, 7, 3);
    await tickSleep(p, 1);
    expect((await visible()) === true, 'the next room brings a closed panel back (a fresh panel per room)');

    // Docked: beside the room in the page, which gives the room less width.
    await emit({ type: 'docked', value: true });
    await tickSleep(p, 2);
    expect(await colHome(), 'docked: the column is in the page');
    expect((await visible()) === false, 'docked: the panel window is hidden');
    expect((await p.evaluate(() => window.__desk.content)) === null, 'docked: the window may be any shape');
    const dockedW = await roomW();
    expect(detachedW > dockedW, `the room is wider with the panel in its own window (${detachedW} > ${dockedW})`);
    await emit({ type: 'docked', value: false });
    await emit({ type: 'fullscreen', value: true });
    await tickSleep(p, 2);
    expect(await colHome(), 'full screen docks the panel too');

    // In the room window the panel can be hidden from the corner toggle (panelToggle.ts).
    const colShown = () => p.evaluate(() => document.getElementById('panelcol').style.display !== 'none');
    const toggle = p.locator('#panel-toggle');
    expect(await toggle.isVisible(), 'full screen: the corner toggle is there');
    // Where the room sits: the panel's column is beside it, so its centre is left of the page's.
    const offCentre = () => p.evaluate(() => {
      const r = document.getElementById('screen').getBoundingClientRect();
      return Math.round(innerWidth / 2 - (r.left + r.width / 2));
    });
    const withPanel = await offCentre();
    await toggle.click();
    await p.waitForFunction(() => document.getElementById('panelcol').style.display === 'none');
    expect(true, 'the toggle hides the panel');
    const without = await offCentre();
    expect(withPanel > 20 && Math.abs(without) <= 1, `...and the room takes the whole width, centred in it (off by ${withPanel}px, then ${without}px)`);
    await p.keyboard.press('Space');
    await tickSleep(p, 2);
    expect(!(await colShown()), 'Space swaps the fish, it does not press the toggle');
    await toggle.click();
    await p.waitForFunction(() => document.getElementById('panelcol').style.display !== 'none' && document.getElementById('panelcol').style.width === '');
    expect(true, 'the toggle brings it back');
    await toggle.click();
    await p.waitForFunction(() => document.getElementById('panelcol').style.display === 'none');
    await emit({ type: 'show' });
    await p.waitForFunction(() => document.getElementById('panelcol').style.display !== 'none' && document.getElementById('panelcol').style.width === '');
    expect(true, '"Show Control Panel" brings a hidden panel back too');
    await emit({ type: 'fullscreen', value: false });
    await tickSleep(p, 2);
    expect(!(await colHome()) && (await visible()) === true, 'leaving full screen puts it back in its window');
    expect(!(await toggle.isVisible()), 'with the panel in its own window there is no toggle');

    // A reload (the fatal screen's Reload, GPU-loss recovery) leaves the named popup alive
    // with the old page's panel in it. The next room must set it up afresh, not beside it.
    await reloadApp(p);
    await selectRoom(p, 7, 3);
    await tickSleep(p, 2);
    const canvases = await popup.evaluate(() => document.querySelectorAll('#panel').length);
    expect(canvases === 1, `after a reload the panel window holds one panel (${canvases})`);
  },
  {
    init: () => {
      const listeners = [];
      window.__desk = { visible: null, content: undefined, quits: 0, emit: (e) => listeners.forEach((l) => l(e)) };
      window.ff4eDesktop = {
        panelDocked: false,
        setPanelVisible: (v) => {
          window.__desk.visible = v;
        },
        setContentSize: (size) => {
          window.__desk.content = size;
        },
        quit: () => {
          window.__desk.quits++;
        },
        onPanelEvent: (l) => listeners.push(l),
      };
    },
  },
);
