/**
 * `vo build`: selected takes -> game-ready lines (cave reverb, Czech-like ending), plus an
 * in-game preview that spaces the lines the way the room script does. `vo export`: an archive
 * of the selected raw takes, the only artefacts that cannot be regenerated bit-exactly.
 *
 * Packing the built lines into an English .ffs2 per room (like tools/stage-voices.ts) needs the
 * game to learn a voice language first; that is a separate change.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { decode, encode, seconds, type Pcm } from './audio.js';
import { czechWav } from './czech.js';
import { roomLines } from './generate.js';
import { applyPost } from './reverb.js';
import { loadCast, loadScript, loadSelected, takeAudio, takesDir } from './store.js';
import { LOCK_SLACK, REPO_DIR, VO_DIR, roomCache, roomId } from './types.js';

const TICK = 0.08; // one logic tick, src/app/stageGeometry.ts LOGIC_MS

export const builtLine = (room: number, line: string): string => join(roomCache(room), 'build', `${line}.mp3`);

export function buildRoom(room: number): { built: number; skipped: string[] } {
  const cast = loadCast();
  const script = loadScript(room);
  const sel = loadSelected(room);
  const states = new Map(roomLines(room, cast, script).map((i) => [i.line, i.state]));
  const skipped: string[] = [];
  let built = 0;
  for (const [line, l] of Object.entries(script.lines)) {
    const s = sel[line];
    const src = s && takeAudio(room, line, s.take);
    if (!s || !src || !existsSync(src)) {
      skipped.push(`${line} (${states.get(line)})`);
      continue;
    }
    if (states.get(line) !== 'ok') console.log(`  note: ${line} is ${states.get(line)}; building its current selection anyway`);
    const post = { ...cast.post, ...cast.voices[l.speaker]?.post };
    let out = applyPost(decode(src), post);
    if (l.lockSec !== undefined) out = fitToLock(src, out, l.lockSec, (dry) => applyPost(dry, post));
    encode(out, builtLine(room, line));
    built++;
  }
  return { built, skipped };
}

/**
 * Make a built line last exactly `lockSec`: speed the dry take up (pitch kept, ffmpeg atempo)
 * just enough that the reverbed result fits, then pad or cut to the sample — the game waits
 * for this length, and something else (a recorded demo) is paced against it.
 */
export function fitToLock(dryFile: string, built: Pcm, lockSec: number, post: (dry: Pcm) => Pcm): Pcm {
  const target = Math.round(lockSec * built.rate);
  let res = built;
  if (res.data.length > target) {
    const factor = Math.min(LOCK_SLACK, (res.data.length / target) * 1.01);
    const dir = mkdtempSync(join(tmpdir(), 'vo-fit-'));
    try {
      const sped = join(dir, 'a.wav');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', dryFile, '-af', `atempo=${factor.toFixed(4)}`, sped]);
      res = post(decode(sped, built.rate));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const out = new Float32Array(target);
  out.set(res.data.subarray(0, target));
  const fade = Math.round(0.03 * built.rate);
  if (res.data.length > target) for (let i = 0; i < fade; i++) out[target - 1 - i]! *= i / fade;
  return { data: out, rate: built.rate };
}

/** Lines one after another, each scene line waiting its scripted delay after the previous one ends. */
export function ingamePreview(room: number, lang: 'en' | 'cz'): string | null {
  const script = loadScript(room);
  const rate = 44100;
  const parts: Array<{ at: number; pcm: Pcm }> = [];
  let tick = 0;
  for (const scene of script.scenes) {
    if (!scene.delays) continue;
    scene.lines.forEach((line, k) => {
      const file = lang === 'cz' ? czechWav(room, line) : builtLine(room, line);
      if (!existsSync(file)) return;
      tick += scene.delays![k] ?? 6;
      const pcm = decode(file, rate);
      parts.push({ at: tick * TICK, pcm });
      tick += Math.ceil(seconds(pcm) / TICK);
    });
    tick += Math.round(2.5 / TICK);
  }
  if (!parts.length) return null;
  const end = parts.at(-1)!;
  const out = new Float32Array(Math.ceil((end.at + seconds(end.pcm)) * rate) + 1);
  for (const p of parts) out.set(p.pcm.data, Math.round(p.at * rate));
  const file = join(roomCache(room), 'build', `_ingame_${lang}.mp3`);
  encode({ data: out, rate }, file);
  return file;
}

export function exportSelected(rooms: readonly number[]): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const outDir = join(REPO_DIR, 'out', 'voiceover');
  mkdirSync(outDir, { recursive: true });
  const zip = join(outDir, `selected-${stamp}.zip`);
  const files = [relative(REPO_DIR, join(VO_DIR, 'cast.json'))];
  for (const room of rooms) {
    files.push(relative(REPO_DIR, join(VO_DIR, 'script', `${roomId(room)}.json`)), relative(REPO_DIR, join(VO_DIR, 'selected', `${roomId(room)}.json`)));
    for (const [line, s] of Object.entries(loadSelected(room))) {
      for (const ext of ['mp3', 'json']) {
        const f = join(takesDir(room, line), `${s.take}.${ext}`);
        if (existsSync(f)) files.push(relative(REPO_DIR, f));
      }
    }
  }
  execFileSync('zip', ['-q', '-X', zip, ...files], { cwd: REPO_DIR });
  return zip;
}
