/**
 * Package the desktop app: `npm run desktop:dist -- --mac` (or `--win`) from the repo root.
 *
 * Expects the staged site in `../dist` — the root script runs `vite build` and
 * `tools/stage-pages-assets.mjs` first — and stamps the app with the game's own version
 * (the root package.json), so the desktop build never carries a number of its own.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'data'))) {
  console.error('desktop: ../dist is missing or not staged; run `npm run desktop:dist` from the repo root.');
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
const args = ['electron-builder', `-c.extraMetadata.version=${version}`, ...process.argv.slice(2)];
const r = spawnSync('npx', args, { cwd: here, stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
