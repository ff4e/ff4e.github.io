import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FISH_BODY_FILE, FISH_HEAD_FILE } from '../src/render/enhancedArtSource.js';
import { TL_MLUVI_NA, TL_OTOCKA } from '../src/render/renderRoom.js';
import { aiFishKey, aiFishUrl, aiWholeFishKey } from '../src/render/roomAi.js';

/**
 * The AI tier ships WebP, but fish frames are looked up through FISH_BODY_FILE /
 * FISH_HEAD_FILE, which are shared with the enhanced tier and therefore name PNGs.
 * loadAiFish bridges that by keying its map on the .png name.
 *
 * When that bridge was missing every lookup missed and `drawFish` returned early, so
 * NO fish were drawn in any room — and nothing failed loudly: the room still rendered,
 * the canvas was still the right size, no request 404'd. Only looking at the screen
 * revealed it. These tests assert the two names actually meet.
 *
 * The tier ships WHOLE-FISH frames (tools/studio/lib/wholeFish.mjs): each body with its
 * head composed in, right-facing only. So the set must hold every body × head pair the
 * renderer can ask for, under the key it asks with (aiWholeFishKey).
 */
const FISH_DIR = join(process.cwd(), 'public/enhanced-ai/_fish');
const SKELETON_FILE = 'body_skeleton_00.png';

type Manifest = Record<'small' | 'big', Record<'left' | 'right', string[]>>;

const scales = existsSync(FISH_DIR)
  ? readdirSync(FISH_DIR).filter((d) => /^x\d+$/.test(d)).sort()
  : [];

describe.skipIf(scales.length === 0)('AI fish manifests', () => {
  it('ships a set for every scale the rooms ask for', () => {
    const roomsDir = join(process.cwd(), 'public/enhanced-ai');
    const wanted = new Set<number>();
    for (const r of readdirSync(roomsDir)) {
      const f = join(roomsDir, r, 'ai.json');
      if (existsSync(f)) wanted.add(JSON.parse(readFileSync(f, 'utf8')).scale);
    }
    for (const s of wanted) expect(scales, `fish set for x${s}`).toContain(`x${s}`);
  });

  for (const scale of scales) {
    describe(scale, () => {
      const man = JSON.parse(
        readFileSync(join(FISH_DIR, scale, 'manifest.json'), 'utf8'),
      ) as Manifest;

      // What loadAiFish will end up keying its Map on.
      // aiFishKey is the LOADER's own rule, imported rather than re-implemented: a copy
      // here would still pass if the loader dropped the mapping, which is exactly the
      // bug this file exists to catch.
      const keys = (size: 'small' | 'big', facing: 'left' | 'right'): Set<string> =>
        new Set((man[size]?.[facing] ?? []).map(aiFishKey));

      it('covers every body × head the renderer can ask for, under its own keys', () => {
        // fishFrame.ts gives the turn (tl_otocka) and turned-to-partner (tl_mluvi_na)
        // bodies no head; every other mapped body can wear any mapped head (headFor).
        const bare = new Set<number>([...TL_OTOCKA, ...TL_MLUVI_NA]);
        const wanted: string[] = [];
        for (const [frame, body] of Object.entries(FISH_BODY_FILE)) {
          wanted.push(aiWholeFishKey(body));
          if (bare.has(Number(frame))) continue;
          for (const head of Object.values(FISH_HEAD_FILE)) wanted.push(aiWholeFishKey(body, head));
        }
        for (const size of ['small', 'big'] as const) {
          const have = keys(size, 'right');
          const missing = wanted.filter((f) => !have.has(f));
          expect(missing, `${size}/right covers every whole-fish frame`).toEqual([]);
        }
      });

      it('ships the skeleton frame the death dissolve needs', () => {
        for (const size of ['small', 'big'] as const) {
          for (const facing of ['left', 'right'] as const) {
            expect(keys(size, facing).has(SKELETON_FILE), `${size}/${facing}`).toBe(true);
          }
        }
      });

      it('lists only files that exist on disk', () => {
        for (const size of ['small', 'big'] as const) {
          for (const facing of ['left', 'right'] as const) {
            for (const f of man[size]?.[facing] ?? []) {
              // Built with the LOADER's path rule, so a change there fails here rather
              // than shipping a set the runtime cannot find.
              const url = aiFishUrl(`${FISH_DIR}/${scale}/`, size, facing, f);
              expect(existsSync(url), url).toBe(true);
            }
          }
        }
      });
    });
  }
});
