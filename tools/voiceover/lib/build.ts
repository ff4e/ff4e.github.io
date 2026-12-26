/**
 * `vo build`: selected takes -> game-ready lines (cave reverb, Czech-like ending), plus an
 * in-game preview that spaces the lines the way the room script does. `vo export`: an archive
 * of the selected raw takes, the only artefacts that cannot be regenerated bit-exactly.
 *
 * Packing the built lines into an English .ffs2 per room (like tools/stage-voices.ts) needs the
 * game to learn a voice language first; that is a separate change.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { decode, encode, seconds, type Pcm } from './audio.js';
import { czechWav } from './czech.js';
import { roomLines } from './generate.js';
import { applyPost, postFor } from './reverb.js';
import { speechLevel } from './audio.js';
import type { Cast, PostSpec, RoomScript } from './types.js';
import { loadCast, loadScript, loadSelected, takeAudio, takeFile } from './store.js';
import { REPO_DIR, VO_DIR, roomCache, roomId } from './types.js';

const TICK = 0.08; // one logic tick, src/app/stageGeometry.ts LOGIC_MS

/** The Czech line's speech level, or undefined when it has no Czech recording. */
export function czechLevel(room: number, line: string): number | undefined {
  try {
    const cz = decode(czechWav(room, line), 22050);
    return speechLevel(cz.data, cz.rate);
  } catch {
    return undefined;
  }
}

/** A line's post-processing as the game hears it: its settings, matched to the Czech line's loudness. */
export function linePost(cast: Cast, script: RoomScript, line: string): PostSpec {
  const post = postFor(cast, script, script.lines[line]!.speaker, line);
  return post.matchCzech ? { ...post, matchDb: czechLevel(script.room, line) } : post;
}

export const builtLine = (room: number, line: string): string => join(roomCache(room), 'build', `${line}.mp3`);

export function buildRoom(room: number): { built: number; skipped: string[] } {
  const cast = loadCast();
  const script = loadScript(room);
  const sel = loadSelected(room);
  const states = new Map(roomLines(room, cast, script).map((i) => [i.line, i.state]));
  const skipped: string[] = [];
  let built = 0;
  for (const [line, l] of Object.entries(script.lines)) {
    if (cast.voices[l.speaker]?.original) continue; // keeps its Czech recording
    const s = sel[line];
    const src = s && takeAudio(room, line, s.take);
    if (!s || !src || !existsSync(src)) {
      skipped.push(`${line} (${states.get(line)})`);
      continue;
    }
    if (states.get(line) !== 'ok') console.log(`  note: ${line} is ${states.get(line)}; building its current selection anyway`);
    const post = linePost(cast, script, line);
    encode(applyPost(decode(src), post), builtLine(room, line));
    built++;
  }
  return { built, skipped };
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
      if (lang === 'cz' && script.lines[line]?.added) return;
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
        const f = takeFile(room, line, s.take, ext as 'mp3' | 'json');
        if (existsSync(f)) files.push(relative(REPO_DIR, f));
      }
    }
  }
  execFileSync('zip', ['-q', '-X', zip, ...files], { cwd: REPO_DIR });
  return zip;
}
