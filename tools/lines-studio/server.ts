/**
 * Lines studio — decide, per conversation, what a room does when an undo makes it say the
 * conversation again (`src/core/undoRepeats.ts`).
 *
 *   npm run studio:lines            (optional PORT, default 8110)
 *
 * Lists every conversation the undo-repeat scan (`test/undo-repeat-scan.test.ts`, its
 * result committed as `scan.json` beside this file) heard again because of an undo, with
 * the subtitles of each line, its voice, and how often it came. Decisions are written to
 * `src/data/undoRepeats.json`, which the game reads.
 */
import { createServer, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeSound, FFS_SAMPLE_RATE } from '../../src/audio/ffs.js';
import { parseFft, type FftEntry } from '../../src/data/fft.js';
import { ROOMS } from '../../src/data/roomTable.js';
import { vectorSubtitleText } from '../../src/render/subtitleChars.js';
import type { RepeatDecision, RepeatMode } from '../../src/core/undoRepeats.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const DATA = join(root, 'public', 'data');
const SCAN = join(here, 'scan.json');
const DECISIONS = join(root, 'src', 'data', 'undoRepeats.json');
const PORT = Number(process.env.PORT || 8110);
const MODES: RepeatMode[] = ['replay', 'skip', 'once', 'alt', 'backoff', 'p50', 'p25'];

interface ScanRoom {
  num: number;
  moves: number;
  stoppedAt?: number;
  conversations: { opener: string; repeats: number; lines: { name: string; prior: number }[]; origins?: unknown; plainPlays?: number; variants?: string[] }[];
}

const pad = (n: number): string => String(n).padStart(3, '0');
const fftCache = new Map<number, Map<string, FftEntry>>();
function fft(num: number): Map<string, FftEntry> {
  let m = fftCache.get(num);
  if (!m) {
    const path = join(DATA, 'Title', `${pad(num)}.fft`);
    m = new Map(existsSync(path) ? parseFft(readFileSync(path)).map((e) => [e.name, e]) : []);
    fftCache.set(num, m);
  }
  return m;
}
/** A line's room: its own, or (shared idle chatter) the first room whose FFT has it. */
function lineRoom(num: number, name: string): number | null {
  if (fft(num).has(name)) return num;
  for (let i = 1; i <= ROOMS.length; i++) if (fft(i).has(name)) return i;
  return null;
}

const isFish = (name: string): boolean => name.includes('-m-') || name.includes('-v-');
function speaker(name: string, prior: number): string {
  if (prior === 1 || name.includes('-m-')) return 'little fish';
  if (prior === 2 || name.includes('-v-')) return 'big fish';
  return 'someone else';
}
function lineInfo(num: number, name: string, prior: number) {
  const at = lineRoom(num, name);
  const e = at === null ? undefined : fft(at).get(name);
  return { name, prior, speaker: speaker(name, prior), room: at, cz: vectorSubtitleText(e?.cz.text ?? '').trim(), en: vectorSubtitleText(e?.en.text ?? '').trim(), color: e?.en.color ?? '' };
}

function loadDecisions(): Record<string, RepeatDecision> {
  return existsSync(DECISIONS) ? JSON.parse(readFileSync(DECISIONS, 'utf8')) : {};
}

function data() {
  const scan = existsSync(SCAN) ? (JSON.parse(readFileSync(SCAN, 'utf8')) as { seed: string; wait: number; rooms: Record<string, ScanRoom> }) : null;
  const rooms = Object.entries(scan?.rooms ?? {}).map(([jmeno, r]) => ({
    jmeno,
    num: r.num,
    moves: r.moves,
    stoppedAt: r.stoppedAt ?? null,
    conversations: r.conversations.map((c) => ({ opener: c.opener, repeats: c.repeats, origins: c.origins ?? null, plainPlays: c.plainPlays ?? null, variants: c.variants ?? null, lines: c.lines.map((l) => lineInfo(r.num, l.name, l.prior)) })),
    fishLines: [...fft(r.num).values()].filter((e) => isFish(e.name)).map((e) => ({ name: e.name, cz: vectorSubtitleText(e.cz.text).trim(), en: vectorSubtitleText(e.en.text).trim() })),
  }));
  return { scan: scan ? { seed: scan.seed, wait: scan.wait } : null, modes: MODES, rooms, decisions: loadDecisions() };
}

/** 16-bit mono PCM as a WAV file. */
function wav(samples: Int16Array): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(FFS_SAMPLE_RATE, 24);
  b.writeUInt32LE(FFS_SAMPLE_RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples.length * 2, 40);
  Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).copy(b, 44);
  return b;
}

/** Check one decision against the room it belongs to: alt lines must be that room's fish lines. */
function validate(d: unknown, num: number): RepeatDecision | string {
  if (typeof d !== 'object' || d === null) return 'decision must be an object';
  const { mode, alt } = d as { mode?: unknown; alt?: unknown };
  if (!MODES.includes(mode as RepeatMode)) return `unknown mode ${String(mode)}`;
  if (mode !== 'alt') return { mode: mode as RepeatMode };
  if (!Array.isArray(alt) || alt.length === 0) return 'alt needs at least one line';
  const own = fft(num);
  for (const l of alt) if (typeof l !== 'string' || !isFish(l) || !own.has(l)) return `${String(l)} is not a fish line of this room`;
  return { mode: 'alt', alt: alt as string[] };
}

function saveDecisions(d: Record<string, RepeatDecision>): void {
  const sorted = Object.fromEntries(Object.entries(d).sort(([a], [b]) => a.localeCompare(b)));
  const tmp = `${DECISIONS}.tmp`;
  writeFileSync(tmp, JSON.stringify(sorted, null, 2) + '\n');
  renameSync(tmp, DECISIONS);
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const send = (res: ServerResponse, code: number, type: string, body: string | Buffer): void => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
};
const json = (res: ServerResponse, code: number, v: unknown): void => send(res, code, 'application/json', JSON.stringify(v));

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/api/data') return json(res, 200, data());
    if (req.method === 'GET' && url.pathname === '/api/voice') {
      const num = lineRoom(Number(url.searchParams.get('room')), url.searchParams.get('name') ?? '');
      const e = num === null ? undefined : fft(num).get(url.searchParams.get('name')!);
      if (!e || num === null) return json(res, 404, { error: 'no such line' });
      const ffs = readFileSync(join(DATA, 'Sound', `${pad(num)}.ffs`));
      return send(res, 200, 'audio/wav', wav(decodeSound(ffs, e.zvuk, e.delka)));
    }
    if (req.method === 'POST' && url.pathname === '/api/decision') {
      // Only this page may write the table: another site open in the same browser could
      // otherwise post here (a text/plain POST needs no preflight), and DNS rebinding
      // reaches 127.0.0.1 under a foreign Host.
      const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
      const origin = req.headers.origin;
      if (!hosts.includes(req.headers.host ?? '') || (origin !== undefined && !hosts.some((h) => origin === `http://${h}`)) || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
        return json(res, 403, { error: 'forbidden' });
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const { opener, room, decision } = JSON.parse(body) as { opener: string; room: number; decision: unknown };
          if (typeof opener !== 'string' || !opener) return json(res, 400, { error: 'opener missing' });
          const all = loadDecisions();
          if (decision === null) delete all[opener];
          else {
            const v = validate(decision, room);
            if (typeof v === 'string') {
              console.log(`${new Date().toLocaleTimeString()} ${opener}: rejected, ${v}`);
              return json(res, 400, { error: v });
            }
            all[opener] = v;
          }
          saveDecisions(all);
          console.log(`${new Date().toLocaleTimeString()} ${opener}: ${all[opener] ? JSON.stringify(all[opener]) : 'undecided (entry removed)'}`);
          json(res, 200, all);
        } catch (err) {
          json(res, 400, { error: String(err) });
        }
      });
      return;
    }
    if (req.method === 'GET') {
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const path = join(here, 'public', file);
      if (!file.includes('..') && existsSync(path)) return send(res, 200, TYPES[extname(path)] ?? 'application/octet-stream', readFileSync(path));
    }
    json(res, 404, { error: 'not found' });
  } catch (err) {
    json(res, 500, { error: String(err) });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Lines studio: http://localhost:${PORT}/`));
