/**
 * The play-statistics Worker: `POST /event` takes the game's messages
 * (`src/platform/analytics.ts`), `GET /` is the dashboard, behind a password.
 *
 * What a message may contain is decided in `src/core/statsEvents.ts`, shared with the game.
 * The one thing added here is the country, from Cloudflare's own lookup; the address itself
 * is used for the rate limit and never stored.
 */
import { parseStatsEvent } from '../src/core/statsEvents.js';
import type { StatsEvent } from '../src/core/statsEvents.js';
import { dashboard } from './dashboard.js';

/** The slice of Cloudflare's D1 API used here. */
export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  run(): Promise<unknown>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ results: Record<string, unknown>[] }[]>;
}

interface Env {
  readonly DB: Database;
  readonly LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** The dashboard's password (`wrangler secret put STATS_PASSWORD`). Unset, it stays shut. */
  readonly STATS_PASSWORD?: string;
  /** Another origin to accept, for local runs only (stats/README.md). */
  readonly EXTRA_ORIGIN?: string;
}

const ORIGIN = 'https://fishfillets.net';
const MAX_BODY = 1024;
/** Stated in public/privacy.html. */
const KEEP_DAYS = 730;
const BOTS = /bot|crawl|spider|slurp|headless|lighthouse|preview/i;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/event') return event(request, env);
    if (url.pathname === '/' && request.method === 'GET') return page(request, env, url);
    return new Response('Not found', { status: 404 });
  },

  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const before = now() - KEEP_DAYS * 86_400;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM visits WHERE at < ?').bind(before),
      env.DB.prepare('DELETE FROM sessions WHERE at < ?').bind(before),
    ]);
  },
};

const now = (): number => Math.floor(Date.now() / 1000);
const address = (request: Request): string => request.headers.get('CF-Connecting-IP') ?? '';

async function event(request: Request, env: Env): Promise<Response> {
  const origin = request.headers.get('Origin');
  if (origin === null || (origin !== ORIGIN && origin !== env.EXTRA_ORIGIN)) return new Response(null, { status: 403 });
  const reply = (status: number): Response =>
    new Response(null, { status, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } });
  if (request.method !== 'POST') return reply(405);
  if (Number(request.headers.get('Content-Length') ?? Infinity) > MAX_BODY) return reply(413);
  if (!(await env.LIMIT.limit({ key: address(request) })).success) return reply(429);
  const parsed = parseStatsEvent(await request.text());
  if (!parsed) return reply(400);
  // Accepted and dropped: a crawler that runs the page is not a player.
  if (BOTS.test(request.headers.get('User-Agent') ?? '')) return reply(204);
  await insert(env.DB, parsed, (request as Request & { cf?: { country?: string } }).cf?.country ?? '').run();
  return reply(204);
}

function insert(db: Database, e: StatsEvent, country: string): Statement {
  if (e.type === 'session') {
    return db
      .prepare('INSERT OR IGNORE INTO sessions (session, at, page, country, platform, version, touch, referrer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(e.session, now(), e.page, country, e.platform, e.version, Number(e.touch), e.referrer);
  }
  // A visit is reported when the tab is hidden and again when it ends. The later report
  // replaces the earlier, and beacons can arrive out of order, so "later" is the longer one.
  return db
    .prepare(
      `INSERT INTO visits (session, seq, at, room, seconds, moves, undos, restarts, deaths, solved, solution, first, progress, ended)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (session, seq) DO UPDATE SET
         seconds = excluded.seconds, moves = excluded.moves, undos = excluded.undos, restarts = excluded.restarts,
         deaths = excluded.deaths, solved = excluded.solved, solution = excluded.solution, ended = excluded.ended
       WHERE excluded.room = visits.room AND excluded.seconds >= visits.seconds AND excluded.ended >= visits.ended`,
    )
    .bind(
      e.session, e.seq, now(), e.room, e.seconds, e.moves, e.undos, e.restarts, e.deaths,
      Number(e.solved), e.solution, Number(e.first), e.progress, Number(e.ended),
    );
}

async function page(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.STATS_PASSWORD) return new Response('STATS_PASSWORD is not set', { status: 503 });
  const given = request.headers.get('Authorization');
  if (given !== null && !(await env.LIMIT.limit({ key: `login:${address(request)}` })).success) {
    return new Response('Too many requests', { status: 429 });
  }
  if (given === null || !(await sameSecret(password(given), env.STATS_PASSWORD))) {
    return new Response('Password required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Fish Fillets statistics", charset="UTF-8"' } });
  }
  return new Response(await dashboard(env.DB, url.searchParams, now()), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      'X-Robots-Tag': 'noindex',
    },
  });
}

/** The password out of a Basic header; the user name is not looked at. */
function password(header: string): string {
  try {
    const text = atob(/^Basic (.+)$/i.exec(header)?.[1] ?? '');
    return new TextDecoder().decode(Uint8Array.from(text.slice(text.indexOf(':') + 1), (c) => c.charCodeAt(0)));
  } catch {
    return '';
  }
}

/** Compared as digests, so the time taken says nothing about how much of a guess matched. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = async (s: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]!), 0) === 0;
}
