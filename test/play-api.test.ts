import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { moduleSizes, nextVersionCode, PACKAGE, sizeProblems, trackId, TV_VERSION_OFFSET } from '../tools/play-api.mjs';

describe('Play release lane', () => {
  it('maps track names to Play track ids, TV ones on the tv: form factor', () => {
    expect(trackId('internal', false)).toBe('qa');
    expect(trackId('internal', true)).toBe('tv:qa');
    expect(trackId('closed', true)).toBe('tv:alpha');
    expect(trackId('friends', false)).toBe('friends');
    expect(() => trackId('tv:qa', false)).toThrow();
  });

  it('numbers the next build past both bundles', () => {
    expect(nextVersionCode([])).toBe(1);
    expect(nextVersionCode([3, TV_VERSION_OFFSET + 3])).toBe(4);
    // a TV-only release moved the TV on alone: the next build must not reuse its code
    expect(nextVersionCode([4, TV_VERSION_OFFSET + 5])).toBe(6);
  });

  it('agrees with the Gradle build on the TV offset and the package', () => {
    const gradle = readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
    expect(gradle).toContain(`versionCode ${TV_VERSION_OFFSET} + defaultConfig.versionCode`);
    expect(gradle).toContain(`applicationId "${PACKAGE}"`);
  });

  it('measures each module of a bundle against Play\'s caps', () => {
    const MB = 2 ** 20;
    const line = (size: number, name: string) => `-rw-r--r--  0.0 unx ${size} b- ${size} defN 81-Jan-01 01:01 ${name}`;
    const zipinfo = [
      'Archive:  app-tv-release.aab',
      line(5 * MB, 'base/lib/arm64-v8a/libmain.so'),
      line(1 * MB, 'base/assets/public/index.html'),
      line(300 * MB, 'gameassets/assets/public/data/Movie/intro_ai.mp4'),
      line(6 * MB, 'BUNDLE-METADATA/com.android.tools.build.debugsymbols/arm64-v8a/libmain.so.dbg'),
      line(1000, 'META-INF/UPLOAD.RSA'),
      line(100, 'BundleConfig.pb'),
    ].join('\n');
    expect(moduleSizes(zipinfo)).toEqual({ base: 6 * MB, gameassets: 300 * MB });
    expect(sizeProblems({ base: 6 * MB, gameassets: 300 * MB })).toEqual([]);
    // the data in the base module, as before the asset pack: what Play would refuse
    expect(sizeProblems({ base: 356 * MB })).toEqual(['module base is 356 MB compressed, over Play\'s 200 MB']);
  });

  it('packs directories that the release builds can drop by name alone', () => {
    // app/build.gradle drops them with aapt's `<dir>NAME`, which matches a directory of that
    // name ANYWHERE in the assets: so outside the packed trees, public/ must have none.
    const vars = readFileSync(new URL('../android/variables.gradle', import.meta.url), 'utf8');
    const list = /packedAssetDirs = \[([^\]]*)\]/.exec(vars)?.[1] ?? '';
    const packed = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    expect(packed).toEqual(['data', 'enhanced', 'enhanced-ai']);
    const pub = new URL('../public', import.meta.url).pathname;
    const top = readdirSync(pub, { withFileTypes: true });
    for (const dir of packed) expect(top.some((d) => d.isDirectory() && d.name === dir)).toBe(true);
    const clashes: string[] = [];
    const walk = (dir: string) => {
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        if (!d.isDirectory()) continue;
        if (packed.includes(d.name)) clashes.push(join(dir, d.name));
        else walk(join(dir, d.name));
      }
    };
    for (const d of top) if (d.isDirectory() && !packed.includes(d.name)) walk(join(pub, d.name));
    expect(clashes).toEqual([]);
  });
});
