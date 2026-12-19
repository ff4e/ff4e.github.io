/** Reading and writing the committed files and the take cache. Writes are atomic (temp file + rename). */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CAST_FILE, SCRIPT_DIR, SELECTED_DIR, roomCache, roomId,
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
}

export const takesDir = (room: number, line: string): string => join(roomCache(room), 'takes', line);
export const takeAudio = (room: number, line: string, take: string): string => join(takesDir(room, line), `${take}.mp3`);

/** Every cached take of a line, oldest first. */
export function loadTakes(room: number, line: string): TakeMeta[] {
  const dir = takesDir(room, line);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson<TakeMeta>(join(dir, f)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function saveTake(room: number, meta: TakeMeta): void {
  writeJson(join(takesDir(room, meta.line), `${meta.take}.json`), meta);
}
