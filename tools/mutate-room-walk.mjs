/**
 * Mutation harness for the shared room walk (src/render/roomWalk.ts).
 *
 * Each entry breaks ONE rule and asserts that every listed test file goes red — each run
 * separately, so the harness reports which file failed to notice. That matters because
 * the rules now have a single implementation: a parity probe cannot catch a refactor
 * that moves the oracle (see `dissolveKeeps` in aiTarget.ts), so these pins assert
 * hand-computed expectations rather than agreement between the two paths, and this
 * harness is what proves the pins actually bite.
 *
 * Where a mutation lists BOTH a faithful and an `ai` test file, it is also evidence that
 * the rule really is shared. Most list one, because only one side has a fixture for it —
 * "all mutations killed" means every listed expectation bites, NOT that every rule is
 * pinned on both sides.
 *
 * Run: node tools/mutate-room-walk.mjs
 *
 * Refuses to run on a dirty working tree, because it edits tracked sources in place;
 * every mutation is reverted from an in-memory snapshot in a `finally`.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const W = 'src/render/roomWalk.ts';
const A = 'src/render/roomAi.ts';
const C = 'src/core/room.ts';       // the shared WreckSwap protocol both replays read
const T = 'src/render/aiTarget.ts'; // the two water-wobble sampling rules, one file
const F = 'src/render/framebuffer.ts'; // the faithful curve both tiers are built on

const ALL_TESTS = [
  'test/render-parity.test.ts',
  'test/darkness.test.ts',
  'test/gspec5.test.ts',
  'test/lode-wreck.test.ts',
  'test/mirror.test.ts',
  'test/roomAi.test.ts',
  'test/rope.test.ts',
  'test/slide.test.ts',
  'test/visibility.test.ts',
];

const MUTATIONS = [
  { rule: 'gspec=2 darkness visibility flip', file: W, tests: ['test/darkness.test.ts', 'test/roomAi.test.ts'],
    from: 'if (it.spec !== 2 && j !== room.littleIdx', to: 'if (it.spec !== 7 && j !== room.littleIdx' },
  { rule: 'gspec=2 ignores `visible` (replaces the normal test, does not AND with it)', file: W,
    tests: ['test/darkness.test.ts', 'test/roomAi.test.ts'],
    from: 'if (it.spec !== 2 && j !== room.littleIdx && j !== room.bigIdx) continue;',
    to: 'if (!it.visible || (it.spec !== 2 && j !== room.littleIdx && j !== room.bigIdx)) continue;' },
  { rule: 'gspec=5 young/old fish swap (big)', file: W, tests: ['test/gspec5.test.ts'],
    from: 'const bigFishIdx = room.gspec === 5 ? room.startBig : room.bigIdx;', to: 'const bigFishIdx = room.bigIdx;' },
  { rule: 'gspec=5 young/old fish swap (little)', file: W, tests: ['test/gspec5.test.ts'],
    from: 'const littleFishIdx = room.gspec === 5 ? room.startLittle : room.littleIdx;',
    to: 'const littleFishIdx = room.littleIdx;' },
  { rule: 'gspec=5 BASE_FRAME forcing (the young fish sit still)', file: W, tests: ['test/gspec5.test.ts'],
    from: 'const anim = room.gspec === 5 ? undefined : fishAnim;', to: 'const anim = fishAnim;' },
  { rule: 'spec=11 / !visible skip', file: W, tests: ['test/visibility.test.ts', 'test/roomAi.test.ts'],
    from: '} else if (it.spec === 11 || !it.visible) {', to: '} else if (it.spec === 12 || !it.visible) {' },
  { rule: 'spec=1 mirror anchor position', file: W, tests: ['test/mirror.test.ts'],
    from: 'if (bmp) mirror = { item: it, index: j, bmp, x: it.x * FSIZE + sx, y: it.y * FSIZE + sy };',
    to: 'if (bmp) mirror = { item: it, index: j, bmp, x: it.x * FSIZE + sx + 1, y: it.y * FSIZE + sy };' },
  { rule: 'spec=1 mirror anchor uses the SLID position', file: W, tests: ['test/mirror.test.ts'],
    from: 'if (bmp) mirror = { item: it, index: j, bmp, x: it.x * FSIZE + sx, y: it.y * FSIZE + sy };',
    to: 'if (bmp) mirror = { item: it, index: j, bmp, x: it.x * FSIZE, y: it.y * FSIZE };' },
  { rule: 'KresliSpec post-pass ordering (mirror applied after the WHOLE item pass)', file: W,
    tests: ['test/mirror.test.ts'],
    from: '    else sink.item(room, it, j, sx, sy);\n  }',
    to: '    else sink.item(room, it, j, sx, sy);\n    if (mirror && it.spec === 1) { sink.mirror(room, mirror); mirror = null; }\n  }' },
  { rule: 'spec=3/4 rope endpoints (pulley end)', file: W, tests: ['test/rope.test.ts'],
    from: 'sink.rope(room, gear.x + 58, gear.y + 27, lift.x + 43, lift.y, col);',
    to: 'sink.rope(room, gear.x + 57, gear.y + 27, lift.x + 43, lift.y, col);' },
  { rule: 'spec=3/4 rope endpoints (lift end)', file: W, tests: ['test/rope.test.ts'],
    from: 'sink.rope(room, gear.x + 58, gear.y + 27, lift.x + 43, lift.y, col);',
    to: 'sink.rope(room, gear.x + 58, gear.y + 27, lift.x + 40, lift.y, col);' },
  { rule: 'spec=3 gear colour sample (col 1, row 58)', file: W, tests: ['test/rope.test.ts'],
    from: 'const ci = 58 * gear.bmp.w + 1;', to: 'const ci = 58 * gear.bmp.w + 2;' },
  { rule: 'spec=3 gear samples the BASE bitmap, not the animation phase', file: W, tests: ['test/rope.test.ts'],
    from: 'gear = { bmp: room.bitmaps[it.bmp] ?? null,', to: 'gear = { bmp: room.bitmaps[it.bmp + it.afaze] ?? null,' },
  { rule: 'spec=3/4 anchors use the SLID position', file: W, tests: ['test/rope.test.ts'],
    from: 'gear = { bmp: room.bitmaps[it.bmp] ?? null, x: it.x * FSIZE + sx, y: it.y * FSIZE + sy };',
    to: 'gear = { bmp: room.bitmaps[it.bmp] ?? null, x: it.x * FSIZE, y: it.y * FSIZE };' },
  { rule: 'slide interpolation rounding', file: W, tests: ['test/slide.test.ts', 'test/roomAi.test.ts'],
    from: 'Math.round(slide * FSIZE)', to: 'Math.floor(slide * FSIZE)' },
  { rule: 'slide direction deltas', file: W, tests: ['test/slide.test.ts'],
    from: 'const sx = shift * DX_DIR[it.dir]!;\n    const sy = shift * DY_DIR[it.dir]!;',
    to: 'const sx = shift * DY_DIR[it.dir]!;\n    const sy = shift * DX_DIR[it.dir]!;' },
  { rule: 'item z-order', file: W, tests: ['test/roomAi.test.ts'],
    from: 'for (let j = 1; j <= room.itemCount; j++) {', to: 'for (let j = room.itemCount; j >= 1; j--) {' },
  { rule: 'x S scaling of item positions (ai sink)', file: A, tests: ['test/roomAi.test.ts'],
    from: 'const px = (cell: number, shift: number): number => (cell * FSIZE + shift) * S;',
    to: 'const px = (cell: number, shift: number): number => (cell * FSIZE + shift) * (S + 1);' },

  // ── LODE's falling wreck ────────────────────────────────────────────────────
  // The replay is pinned against the FAITHFUL renderer, byte-exact, in lode-wreck.test.ts.
  // These prove that pin bites: the sibling AI backend replays through the same functions,
  // so a CPU<->GPU probe cannot kill any of them (see dissolveKeeps / PR #11).
  //
  // The first three live in core/room.ts, which is the ONE definition of how a recorded
  // swap is read. Each lists BOTH tiers' fixtures, so a surviving mutation would mean the
  // enhanced and xS replays are no longer really sharing the rule.
  { rule: 'wreck: recorded offsets decode row-major over swap.width', file: C,
    tests: ['test/lode-wreck.test.ts'],
    from: '    const i = Math.floor(pixel / swap.width);\n    const j = pixel % swap.width;',
    to: '    const j = Math.floor(pixel / swap.width);\n    const i = pixel % swap.width;' },
  { rule: 'wreck: padded background column -> art column (- FFR_EXTRA)', file: C,
    tests: ['test/lode-wreck.test.ts'],
    from: '    fn(i, j, swap.x + j - FFR_EXTRA, swap.y + i);',
    to: '    fn(i, j, swap.x + j, swap.y + i);' },
  { rule: 'wreck: a pixel outside the replaying sprite is skipped', file: C,
    tests: ['test/lode-wreck.test.ts'],
    from: '    if (i >= spriteH || j >= spriteW) continue;', to: '' },
  { rule: 'wreck: the ship is item itemCount - 1', file: C, tests: ['test/lode-wreck.test.ts'],
    from: '  return objects.find((o) => o.item === itemCount - 1) ?? null;',
    to: '  return objects.find((o) => o.item === itemCount) ?? null;' },
  { rule: 'wreck: a swap replays the sprite ITS phase names', file: C,
    tests: ['test/lode-wreck.test.ts'],
    from: '  return wreckObject(objects, itemCount)?.frames[phase] ?? null;',
    to: '  return wreckObject(objects, itemCount)?.frames[0] ?? null;' },

  // ── and the xS half, in roomAi.ts ───────────────────────────────────────────
  { rule: 'wreck: the swap is an EXCHANGE, not an overwrite', file: A, tests: ['test/lode-wreck.test.ts'],
    from: '          const oldBg = bg.data[bp + channel]!;\n          bg.data[bp + channel] = sprite.data[sp + channel]!;\n          sprite.data[sp + channel] = oldBg;',
    to: '          bg.data[bp + channel] = sprite.data[sp + channel]!;' },
  { rule: 'wreck: the background receives the ship (not only the ship the background)',
    file: A, tests: ['test/lode-wreck.test.ts'],
    from: '          const oldBg = bg.data[bp + channel]!;\n          bg.data[bp + channel] = sprite.data[sp + channel]!;\n          sprite.data[sp + channel] = oldBg;',
    to: '          sprite.data[sp + channel] = bg.data[bp + channel]!;' },
  { rule: 'wreck: every native pixel becomes an SxS BLOCK', file: A, tests: ['test/lode-wreck.test.ts'],
    from: '    for (let by = 0; by < S; by++) {', to: '    for (let by = 0; by < 1; by++) {' },
  { rule: 'wreck: the SxS block is square (columns too)', file: A, tests: ['test/lode-wreck.test.ts'],
    from: '      for (let bx = 0; bx < S; bx++) {', to: '      for (let bx = 0; bx < 1; bx++) {' },
  { rule: 'wreck: the window is addressed relative to its own origin (rows)', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '      const ty = dy * S + by - bg.oy;', to: '      const ty = dy * S + by;' },
  { rule: 'wreck: the window is addressed relative to its own origin (columns)', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '        const tx = dx * S + bx - bg.ox;', to: '        const tx = dx * S + bx;' },
  { rule: 'wreck: written pixels are forced OPAQUE (BG_FS writes a=1, canvas-2D does not)',
    file: A, tests: ['test/lode-wreck.test.ts'],
    from: '        bg.data[bp + 3] = 255;\n        sprite.data[sp + 3] = 255;',
    to: '        bg.data[bp + 3] = sprite.data[sp + 3]!;' },
  { rule: 'wreck: rows past the bottom of the xS art are clipped', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '    if (dy < 0 || dy * S >= artH) return;', to: '    if (dy < 0) return;' },
  { rule: 'wreck: columns past the right edge of the xS art are clipped', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '    if (dx < 0 || dx * S >= artW) return;', to: '    if (dx < 0) return;' },
  { rule: 'wreck: the readback rect covers the whole ship footprint', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '  const x1 = Math.min(artW, (swap.x - FFR_EXTRA) * scale + spriteW);',
    to: '  const x1 = Math.min(artW, (swap.x - FFR_EXTRA) * scale + spriteW - 1);' },
  { rule: 'wreck: a no-op swap needs no readback at all', file: A, tests: ['test/lode-wreck.test.ts'],
    from: '  if (swap.pixels.length === 0) return null;', to: '  if (swap.pixels.length < 0) return null;' },
  { rule: 'wreck: the batch window unions EVERY pending footprint', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '    if (r.y + r.h > y1) y1 = r.y + r.h;', to: '    if (r.y + r.h < y1) y1 = r.y + r.h;' },
  { rule: 'wreck: a batch is applied in RECORDED order', file: A, tests: ['test/lode-wreck.test.ts'],
    from: '  for (const { swap, sprite } of pending) {\n    applyWreckSwapScaled',
    to: '  for (const { swap, sprite } of [...pending].reverse()) {\n    applyWreckSwapScaled' },
  { rule: 'wreck: an unresolvable sprite STOPS the batch and is not consumed', file: A,
    tests: ['test/lode-wreck.test.ts'],
    from: '    if (!sprite) break;', to: '    if (!sprite) continue;' },
  { rule: 'wreck: a swap that changed nothing IS consumed', file: A, tests: ['test/lode-wreck.test.ts'],
    from: '    if (!r) continue;', to: '    if (!r) break;' },
  { rule: 'wreck: the mutated background moves the composite cache key', file: A,
    tests: ['test/roomAi.test.ts'],
    from: '`${faze}|${wobble === null ? 0 : count}|${aiImageRevision(bg)}`',
    to: '`${faze}|${wobble === null ? 0 : count}`' },

  // ── the water wobble's two samplings ────────────────────────────────────────
  // The `ai` tier's GPU path resamples the 1998 curve continuously while canvas-2D keeps
  // the quantized original, so the two backends legitimately disagree and NO CPU<->GPU
  // probe can kill any of these. They are pinned in roomAi.test.ts against `waterShift`
  // imported from framebuffer.ts — the faithful definition — and these prove that bites.
  // (The GLSL half of the same rule cannot be reached from vitest; it is pinned in the
  // browser by tools/test-gl-room-ai.mjs step 6, and tools/mutate-gl-room-ai.mjs is the
  // sibling harness that proves THAT step bites.)
  { rule: 'wobble: the scaled row is centred before becoming a native row', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  const row = (y + 0.5) / scale - 0.5;', to: '  const row = y / scale;' },
  { rule: 'wobble: the smooth shift is expressed in SCALED pixels', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  return sh * scale;', to: '  return sh;' },
  // These two live on the SHARED curve in framebuffer.ts (waterShiftAtPhase), which both
  // the faithful tiers and the ai tier's continuous path are built from. That is exactly
  // why they can ONLY be killed by the absolute pin in roomAi.test.ts (hand-computed
  // values): every comparison-based suite has the same curve on both sides of the
  // comparison and moves with the mutation. Verified — render-parity.test.ts diffs two
  // CPU paths that now both call it, and stays green for both of these. Do not re-add it
  // to this list; a test that structurally cannot fail is worse than no test, because it
  // reads like coverage.
  { rule: 'wobble: amplitude is wamp/2, not wamp', file: F, tests: ['test/roomAi.test.ts'],
    from: '  return (wamp / 2) * Math.sin(i / wper + phase);',
    to: '  return wamp * Math.sin(i / wper + phase);' },
  { rule: 'wobble: the row divides by wper', file: F, tests: ['test/roomAi.test.ts'],
    from: '  return (wamp / 2) * Math.sin(i / wper + phase);',
    to: '  return (wamp / 2) * Math.sin(i * wper + phase);' },
  { rule: 'wobble: the ai path is built on the FAITHFUL curve, not a restatement', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  let sh = waterShiftAtPhase(row, phase, w.wamp * swell, w.wper);',
    to: '  let sh = waterShiftAtPhase(row, phase, w.wamp * swell, w.wper) * 1.05;' },
  { rule: 'wobble: the GPU phase uses the SUB-TICK time, not the logic tick', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  return ((w.time / w.wspd) % TAU + TAU) % TAU;',
    to: '  return ((w.count / w.wspd) % TAU + TAU) % TAU;' },
  { rule: 'wobble: the phase divides by wspd', file: T, tests: ['test/roomAi.test.ts'],
    from: '  return ((w.time / w.wspd) % TAU + TAU) % TAU;',
    to: '  return ((w.time * w.wspd) % TAU + TAU) % TAU;' },
  { rule: 'wobble: the faithful table is ROUNDED (Delphi banker\'s), not truncated', file: T,
    tests: ['test/roomAi.test.ts'],
    from: 'out[i] = delphiRound(waterShift(i, w.count, w.wamp, w.wper, w.wspd));',
    to: 'out[i] = Math.trunc(waterShift(i, w.count, w.wamp, w.wper, w.wspd));' },
  { rule: 'wobble: the faithful table is sampled on the LOGIC TICK (canvas-2D caches on it)',
    file: T, tests: ['test/roomAi.test.ts'],
    from: 'out[i] = delphiRound(waterShift(i, w.count, w.wamp, w.wper, w.wspd));',
    to: 'out[i] = delphiRound(waterShift(i, w.time, w.wamp, w.wper, w.wspd));' },

  // ── ripple trains ───────────────────────────────────────────────────────────
  // The `ai` tier's one deliberate liberty, so unlike the wobble above there is no
  // faithful rule to pin it against. What IS pinnable is the set of properties that make
  // it usable at all — deterministic, continuous, ordered, off in a still room — and each
  // of these breaks exactly one of them.
  { rule: 'ripple: arrivals are actually jittered, not a metronome', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  return n * t.periodTicks + (rippleHash(n, 6) - 0.5) * j * t.periodTicks;',
    to: '  return n * t.periodTicks;' },
  { rule: 'ripple: the jitter is BOUNDED, not an accumulating drift', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  return n * t.periodTicks + (rippleHash(n, 6) - 0.5) * j * t.periodTicks;',
    to: '  return n * t.periodTicks + (rippleHash(n, 6) - 0.5) * j * t.periodTicks * n;' },
  { rule: 'ripple: trains RISE (row 0 is the top, so the centre decreases)', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '      c: nativeHeight + 2 * sigma - u * span,',
    to: '      c: -2 * sigma + u * span,' },
  { rule: 'ripple: the crests rise WITH the band', file: T, tests: ['test/roomAi.test.ts'],
    from: '      phase: rippleHash(n, 5) * Math.PI * 2 + t.carrier * age,',
    to: '      phase: rippleHash(n, 5) * Math.PI * 2 - t.carrier * age,' },
  { rule: 'ripple: each fades in and out over its life (nothing pops)', file: T,
    tests: ['test/roomAi.test.ts'],
    from: ' * t.amp * (0.7 + 0.3 * rippleHash(n, 2)) * Math.sin(Math.PI * u),',
    to: ' * t.amp * (0.7 + 0.3 * rippleHash(n, 2)),' },
  { rule: 'ripple: a wamp=0 room gets none (rooms 46/66 and the still-water parity gate)',
    file: T, tests: ['test/roomAi.test.ts'],
    from: '  if (w.wamp === 0 || t.amp <= 0 || t.lifeTicks <= 0 || t.periodTicks <= 0) return [];',
    to: '  if (t.amp <= 0 || t.lifeTicks <= 0 || t.periodTicks <= 0) return [];' },
  { rule: 'ripple: amplitude scales with the room\'s own wamp', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '      amp: (w.wamp / 2) * t.amp * (0.7 + 0.3 * rippleHash(n, 2)) * Math.sin(Math.PI * u),',
    to: '      amp: t.amp * (0.7 + 0.3 * rippleHash(n, 2)) * Math.sin(Math.PI * u),' },
  { rule: 'ripple: frequency scales with the room\'s own wper', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '      k: (t.freq / w.wper) * (0.85 + 0.3 * rippleHash(n, 4)),',
    to: '      k: t.freq * (0.85 + 0.3 * rippleHash(n, 4)),' },
  { rule: 'ripple: the overlap cap keeps the NEWEST trains', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '  for (let n = hi; n >= lo && out.length < cap; n--) {',
    to: '  for (let n = lo; n <= hi && out.length < cap; n++) {' },
  { rule: 'ripple: the carrier phase is what moves the crests', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '    sh += r.amp * Math.exp(-0.5 * e * e) * Math.sin(row * r.k + r.phase);',
    to: '    sh += r.amp * Math.exp(-0.5 * e * e) * Math.sin((row - r.c) * r.k);' },
  { rule: 'ripple: the band is a WINDOW (without it a train is the whole room)', file: T,
    tests: ['test/roomAi.test.ts'],
    from: '    sh += r.amp * Math.exp(-0.5 * e * e) * Math.sin(row * r.k + r.phase);',
    to: '    sh += r.amp * Math.sin(row * r.k + r.phase);' },
];

const run = (tests) => spawnSync('npx', ['vitest', 'run', ...tests], { encoding: 'utf8' });

if (spawnSync('git', ['diff', '--quiet', 'HEAD', '--', W, A, C, T, F]).status !== 0) {
  console.error(`Refusing to run: ${W}, ${A}, ${C}, ${T} or ${F} has uncommitted changes.`);
  console.error('This harness edits those files in place; commit or stash first.');
  process.exit(2);
}

// A mutation "kills" a test by making it fail, which is only meaningful if the test
// passes to begin with. Without this, an already-red suite reports every mutation as
// killed and the harness becomes a rubber stamp.
const baseline = run(ALL_TESTS);
if (baseline.status !== 0) {
  console.error('Refusing to run: the pinned suites are not green before mutating.');
  console.error(baseline.stdout?.slice(-2000) ?? '');
  process.exit(2);
}
console.log(`baseline green (${ALL_TESTS.length} suites)\n`);

let failures = 0;
for (const m of MUTATIONS) {
  const src = fs.readFileSync(m.file, 'utf8');
  const hits = src.split(m.from).length - 1;
  if (hits !== 1) {
    console.log(`SETUP-FAIL  ${m.rule}: pattern matched ${hits} times in ${m.file}`);
    failures++;
    continue;
  }
  let survived = [];
  try {
    fs.writeFileSync(m.file, src.replace(m.from, m.to));
    survived = m.tests.filter((t) => {
      const r = run([t]);
      // Distinguish "the test failed" (killed) from "the runner never ran" (inconclusive).
      if (r.error || r.signal || r.status === null) {
        throw new Error(`could not run ${t}: ${r.error?.message ?? `signal ${r.signal}`}`);
      }
      return r.status === 0;
    });
  } finally {
    fs.writeFileSync(m.file, src);
  }
  const ok = survived.length === 0;
  const why = ok ? '' : `  <- still green: ${survived.join(' ')}`;
  console.log(`${ok ? 'OK   red  ' : 'SURVIVED  '}  ${m.rule}  [${m.tests.join(' ')}]${why}`);
  if (!ok) failures++;
}

console.log(failures === 0 ? '\nAll mutations killed.' : `\n${failures} mutation(s) SURVIVED — those rules are not pinned.`);
process.exit(failures === 0 ? 0 : 1);
