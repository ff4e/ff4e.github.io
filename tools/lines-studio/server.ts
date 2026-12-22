/**
 * `npm run studio:lines`: decide, conversation by conversation, what the game does when an
 * undo brings one back with nothing new to say. Decisions go to `src/data/undoRepeats.json`,
 * which the game reads (`src/core/undoDecisions.ts`). See README.md.
 *
 * Serves on this machine only, port 8110 unless `PORT` says otherwise.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOMS } from '../../src/data/roomTable.js';
import type { Decisions, Mode } from '../../src/core/undoDecisions.js';
import type { Catalog } from './catalog.js';
import { decide, problem } from './decisions.js';
import { fishLines, line, wav } from './texts.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const FILE = process.env.FF_UNDO_REPEATS ?? join(HERE, '..', '..', 'src', 'data', 'undoRepeats.json');
const PORT = Number(process.env.PORT ?? 8110);
const catalog = JSON.parse(readFileSync(join(HERE, 'catalog.json'), 'utf8')) as Catalog;
const read = (): Decisions => (existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as Decisions) : {});

function rooms(): unknown[] {
  const all = read();
  return ROOMS.filter((r) => catalog.rooms[r.jmeno]).map((r) => ({
    num: r.num,
    room: r.jmeno,
    cz: r.cz,
    en: r.en,
    total: catalog.rooms[r.jmeno]!.filter((c) => !c.newOnly).length,
    decided: Object.keys(all[r.jmeno] ?? {}).length,
  }));
}
function room(name: string): unknown {
  const all = read();
  return {
    conversations: catalog.rooms[name]!.map((c) => ({ ...c, lines: c.lines.map((l) => line(name, l)).filter((l) => l !== null), decision: all[name]?.[c.id] ?? null })),
    fishLines: fishLines(name).map((l) => line(name, l)),
  };
}
/** Saves one decision; returns what is wrong with it, '' when it was saved. */
function save(b: { room?: unknown; id?: unknown; mode?: unknown; alt?: unknown }): string {
  const [name, id] = [String(b.room), String(b.id)];
  const next = decide(catalog, read(), name, id, b.mode === null ? null : (String(b.mode) as Mode), typeof b.alt === 'string' ? b.alt : undefined);
  const d = next[name]?.[id];
  const wrong = b.mode === null ? '' : d ? problem(catalog, name, id, d, new Set(fishLines(name))) : `${name}: no conversation ${id} in the catalog`;
  if (wrong !== '') return wrong;
  writeFileSync(`${FILE}.tmp`, `${JSON.stringify(next, null, 1)}\n`);
  renameSync(`${FILE}.tmp`, FILE);
  return '';
}

const json = (res: ServerResponse, code: number, body: unknown): void => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};
async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const u = new URL(req.url ?? '/', 'http://localhost');
  const name = u.searchParams.get('room') ?? '';
  if (req.method === 'POST' && u.pathname === '/api/decide') {
    // Another site's page can post here too; only JSON sent by this page passes.
    if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: 'send JSON' });
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    let wrong: string;
    try {
      wrong = save(JSON.parse(raw) as Parameters<typeof save>[0]);
    } catch (e) {
      wrong = `not saved: ${(e as Error).message}`;
    }
    return json(res, wrong === '' ? 200 : 400, wrong === '' ? { ok: true } : { error: wrong });
  }
  if (req.method !== 'GET') return json(res, 405, { error: 'GET or POST /api/decide' });
  if (u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return void res.end(readFileSync(join(HERE, 'index.html')));
  }
  if (u.pathname === '/api/rooms') return json(res, 200, rooms());
  if (!Object.hasOwn(catalog.rooms, name)) return json(res, 404, { error: 'unknown room' });
  if (u.pathname === '/api/room') return json(res, 200, room(name));
  if (u.pathname === '/voice') {
    const sound = wav(name, u.searchParams.get('line') ?? '');
    if (!sound) return json(res, 404, { error: 'unknown line' });
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': sound.length, 'Cache-Control': 'max-age=3600' });
    return void res.end(sound);
  }
  return json(res, 404, { error: 'unknown' });
}

createServer((req, res) => {
  handle(req, res).catch((e: unknown) => {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: String((e as Error).message) });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Repeats studio: http://localhost:${PORT}/  (saves to ${FILE})`));
