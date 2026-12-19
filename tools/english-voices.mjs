/**
 * The English voice-over, for the app release lanes (release-testflight, release-testflight-tvos,
 * release-play): build it, and refuse to build an app without all of it.
 *
 * The packages are not committed: `npm run build:voices-en` makes them from tools/voiceover/takes
 * into public/data/Sound/en/, as the site's deploy does. Every lane builds from the checkout it
 * runs in, so without this an app carries whatever that tree last packed — nothing, in a fresh
 * worktree, and then the Voices option quietly keeps speaking Czech. They are packed afresh every
 * release, about two minutes, because a tree packed before the takes last changed would ship the
 * old ones just as quietly.
 *
 * What reads them is the same in every app: the phone and tablet apps run the web build, whose
 * staging copies all of public/ (stage-pages-assets.mjs; Android packs data/ into its asset pack),
 * and the TV apps run the native host, which ships `data/Sound/en/` (native/tvos/stage.mjs).
 */
import { execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** tools/voiceover PACKAGES: the scripts past the 72 rooms are the global packages. */
const PACKAGES = { 100: 'x00', 101: 'x01', 102: 'x02', 103: 'x03', 104: 'restored' };

/** The packages a full pack writes, one per script, and which of them are not there. */
export function missingEnglishVoices(repo) {
  const dir = join(repo, 'public', 'data', 'Sound', 'en');
  const ids = readdirSync(join(repo, 'tools', 'voiceover', 'script'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => PACKAGES[Number(f.slice(0, -5))] ?? f.slice(0, -5));
  const missing = ids.flatMap((id) => [`${id}.ffs2`, `${id}.json`].filter((f) => !existsSync(join(dir, f))));
  return { packages: ids.length, missing };
}

/** Pack every package afresh and check none is missing; `die` on either failing. */
export function buildEnglishVoices(repo, die) {
  try {
    execSync('ffmpeg -version', { stdio: 'ignore' });
  } catch {
    die('ffmpeg is not on PATH: the English voice packages are encoded with it (brew install ffmpeg)');
  }
  console.log('packing the English voice-over (npm run build:voices-en, about two minutes)…');
  try {
    execSync('npm run build:voices-en', { cwd: repo, stdio: ['ignore', 'ignore', 'inherit'] });
  } catch {
    die('npm run build:voices-en failed: the app would ship without the English voices');
  }
  const { packages, missing } = missingEnglishVoices(repo);
  if (missing.length) die(`the English voice packages are incomplete: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}`);
  console.log(`English voice-over: ${packages} packages in public/data/Sound/en/`);
}
