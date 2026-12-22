/** Checking and writing `src/data/undoRepeats.json`, for the studio and for its test. */
import { fishOf, MODES, type Decision, type Decisions, type Mode } from '../../src/core/undoDecisions.js';
import type { Catalog } from './catalog.js';

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** What is wrong with a decision, '' for nothing. `fishLines`: the lines the room's fish have. */
export function problem(catalog: Catalog, room: string, id: string, d: Decision, fishLines: ReadonlySet<string>): string {
  const c = catalog.rooms[room]?.find((x) => x.id === id);
  if (!c) return `${room}: no conversation ${id} in the catalog`;
  if (c.newOnly) return `${room} ${id}: it never repeats with nothing new to say`;
  if (!MODES.includes(d.mode)) return `${room} ${id}: unknown mode ${String(d.mode)}`;
  if (d.mode === 'alt' && (d.alt === undefined || !fishLines.has(d.alt) || fishOf(d.alt) === 0)) return `${room} ${id}: ${d.alt ?? 'nothing'} is not a line of this room's fish`;
  if (d.mode !== 'alt' && d.alt !== undefined) return `${room} ${id}: a line is only for "alt"`;
  if (!same(d.openers, c.openers) || !same(d.lines, c.lines)) return `${room} ${id}: its lines differ from the catalog's; decide it again`;
  return '';
}

/** The file with one conversation decided (or, with `mode` null, no longer decided), in catalog order. */
export function decide(catalog: Catalog, all: Decisions, room: string, id: string, mode: Mode | null, alt?: string): Decisions {
  const out: Record<string, Record<string, Decision>> = {};
  for (const [r, conversations] of Object.entries(catalog.rooms)) {
    for (const c of conversations) {
      let d = all[r]?.[c.id];
      if (r === room && c.id === id) d = mode === null ? undefined : { mode, ...(mode === 'alt' && alt !== undefined ? { alt } : {}), openers: c.openers, lines: c.lines };
      if (d) (out[r] ??= {})[c.id] = d;
    }
  }
  return out;
}
