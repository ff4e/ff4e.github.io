/** Reading and writing the committed files and the take cache. Writes are atomic (temp file + rename). */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CAST_FILE, KEPT_DIR, SCRIPT_DIR, SELECTED_DIR, roomCache, roomId,
  type Cast, type RoomScript, type Selection, type TakeMeta,
} from './types.js';

export function readJson<T>(path: string, fallback?: T): T {
  if (!existsSync(path)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`missing ${path}`);
  }
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, path);
}

export const loadCast = (): Cast => readJson<Cast>(CAST_FILE);
export const saveCast = (c: Cast): void => writeJson(CAST_FILE, c);

export const scriptPath = (room: number): string => join(SCRIPT_DIR, `${roomId(room)}.json`);
export const loadScript = (room: number): RoomScript => readJson<RoomScript>(scriptPath(room));
export const saveScript = (s: RoomScript): void => writeJson(scriptPath(s.room), s);

/** Rooms that have a script, in number order. */
export function scriptedRooms(): number[] {
  if (!existsSync(SCRIPT_DIR)) return [];
  return readdirSync(SCRIPT_DIR).filter((f) => /^\d{3}\.json$/.test(f)).map((f) => Number(f.slice(0, 3))).sort((a, b) => a - b);
}

const selectedPath = (room: number): string => join(SELECTED_DIR, `${roomId(room)}.json`);
export const loadSelected = (room: number): Record<string, Selection> => readJson(selectedPath(room), {});
export function saveSelected(room: number, sel: Record<string, Selection>): void {
  const sorted = Object.fromEntries(Object.entries(sel).sort(([a], [b]) => a.localeCompare(b)));
  writeJson(selectedPath(room), sorted);
  keepSelected(room, sorted);
}

export const takesDir = (room: number, line: string): string => join(roomCache(room), 'takes', line);
const keptDir = (room: number, line: string): string => join(KEPT_DIR, roomId(room), line);

/** A take's file: the cache's copy, else the committed one (takes/); a new take is written to the cache. */
export function takeFile(room: number, line: string, take: string, ext: 'mp3' | 'json'): string {
  const cached = join(takesDir(room, line), `${take}.${ext}`);
  if (existsSync(cached)) return cached;
  const kept = join(keptDir(room, line), `${take}.${ext}`);
  return existsSync(kept) ? kept : cached;
}
export const takeAudio = (room: number, line: string, take: string): string => takeFile(room, line, take, 'mp3');

/** Every take of a line, cached or committed, oldest first. */
export function loadTakes(room: number, line: string): TakeMeta[] {
  const byTake = new Map<string, TakeMeta>();
  for (const dir of [keptDir(room, line), takesDir(room, line)]) { // the cache's copy wins
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const m = readJson<TakeMeta>(join(dir, f));
      byTake.set(m.take, m);
    }
  }
  return [...byTake.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function saveTake(room: number, meta: TakeMeta): void {
  writeJson(join(takesDir(room, meta.line), `${meta.take}.json`), meta);
}

/**
 * Make takes/NNN/ hold exactly the selected take of each line (audio and metadata), copied from
 * the cache. A line keeps its committed take until the newly selected one is in the cache.
 */
export function keepSelected(room: number, sel: Record<string, Selection> = loadSelected(room)): void {
  const roomDir = join(KEPT_DIR, roomId(room));
  for (const [line, s] of Object.entries(sel)) {
    if (!s.take) continue;
    const dir = keptDir(room, line);
    let have = true;
    for (const ext of ['mp3', 'json']) {
      const from = join(takesDir(room, line), `${s.take}.${ext}`), to = join(dir, `${s.take}.${ext}`);
      if (existsSync(from)) {
        if (existsSync(to) && readFileSync(from).equals(readFileSync(to))) continue;
        mkdirSync(dir, { recursive: true });
        copyFileSync(from, to);
      } else if (!existsSync(to)) have = false;
    }
    if (have) for (const f of readdirSync(dir)) if (!f.startsWith(`${s.take}.`)) rmSync(join(dir, f));
  }
  if (existsSync(roomDir)) for (const line of readdirSync(roomDir)) if (!sel[line]?.take) rmSync(join(roomDir, line), { recursive: true });
}
