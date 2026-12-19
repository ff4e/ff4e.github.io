/**
 * UI probe: the control panel beside the room, in the browser — its size cap
 * (`PANEL_MAX_SCALE`, src/app/layout.ts) and the corner toggle that hides it with a slide
 * (src/app/panelToggle.ts). The desktop app's variant of the same toggle is covered by
 * test-panel-window.mjs, with its stand-in shell.
 */
import { selectRoom, tickSleep, withApp } from './ui-lib.mjs';

await withApp(async ({ p, expect }) => {
  await p.setViewportSize({ width: 2048, height: 1152 });
  await selectRoom(p, 8, 3);
  await tickSleep(p, 2);
  const col = () => p.evaluate(() => {
    const c = document.getElementById('panelcol');
    const r = document.getElementById('screen').getBoundingClientRect();
    return { display: c.style.display, width: c.getBoundingClientRect().width, panelW: document.getElementById('panel').clientWidth, offCentre: Math.round(innerWidth / 2 - (r.left + r.width / 2)) };
  });
  const before = await col();
  expect(Math.abs(before.panelW - 155 * 1.25) <= 1, `in a big window the panel stops at 1.25x (${before.panelW.toFixed(1)}px wide)`);

  const toggle = p.locator('#panel-toggle');
  expect(await toggle.isVisible(), 'the corner toggle is there in a room');
  // Every frame of the slide, sampled in the page: the column only narrows, and any frame
  // caught part-way has the room part-way to the centre. How many frames there are depends on
  // the machine's load, so their number is reported, not asserted.
  const frames = await p.evaluate(() => new Promise((done) => {
    const out = [];
    const t0 = performance.now();
    const sample = () => {
      const c = document.getElementById('panelcol');
      const r = document.getElementById('screen').getBoundingClientRect();
      out.push({ w: c.style.display === 'none' ? 0 : c.getBoundingClientRect().width, off: innerWidth / 2 - (r.left + r.width / 2) });
      if (c.style.display === 'none' || performance.now() - t0 > 3000) done(out);
      else requestAnimationFrame(sample);
    };
    document.getElementById('panel-toggle').click();
    requestAnimationFrame(sample);
  }));
  const narrowing = frames.every((f, i) => i === 0 || f.w <= frames[i - 1].w + 0.5);
  const mid = frames.filter((f) => f.w > 2 && f.w < before.width - 2);
  expect(narrowing, `the column only narrows while it slides (${frames.length} frames, ${mid.length} part-way)`);
  expect(mid.every((f) => f.off < before.offCentre + 1 && f.off > -1), 'part-way, the room is part-way to the centre');
  await p.waitForFunction(() => document.getElementById('panelcol').style.display === 'none');
  const after = await col();
  expect(Math.abs(after.offCentre) <= 1, `hidden: the room is centred (${after.offCentre} px off)`);
  await p.keyboard.press('Space');
  await tickSleep(p, 4);
  expect((await col()).display === 'none', 'Space swaps the fish, it does not press the toggle');

  await toggle.click();
  await p.waitForFunction(() => document.getElementById('panelcol').style.display !== 'none' && document.getElementById('panelcol').style.width === '');
  const back = await col();
  expect(Math.abs(back.offCentre - before.offCentre) <= 1 && Math.abs(back.panelW - before.panelW) <= 1, 'shown again: everything is back where it was');

  // Hidden stays hidden from room to room.
  await toggle.click();
  await p.waitForFunction(() => document.getElementById('panelcol').style.display === 'none');
  await selectRoom(p, 7, 3);
  await tickSleep(p, 2);
  expect((await col()).display === 'none', 'the next room keeps the panel hidden');
  await p.evaluate(() => window.__ff.showMap());
  await p.waitForFunction(() => window.__ff.screen() === 'map');
  await p.waitForTimeout(200);
  expect(!(await toggle.isVisible()), 'on the map there is no toggle');
});
