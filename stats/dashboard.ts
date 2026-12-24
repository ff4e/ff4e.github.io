/**
 * The dashboard: one HTML page, no script. Every figure comes from the queries in
 * `dashboard()`; medians rather than means, because one player stuck for an hour says less
 * about a room than what most of them do.
 */
import { ROOMS } from '../src/data/roomTable.js';
import { PLATFORMS } from '../src/core/statsEvents.js';
import type { Database } from './worker.js';

const RANGES = [7, 30, 90, 365] as const;

type Row = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function duration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

export async function dashboard(db: Database, params: URLSearchParams, now: number): Promise<string> {
  const days = RANGES.find((d) => String(d) === params.get('days')) ?? 30;
  const platform = PLATFORMS.find((p) => p === params.get('platform')) ?? '';
  const first = params.get('first') === '1';
  const since = now - days * 86_400;

  // ?1 since, ?2 platform or '', ?3 only rooms new to the player.
  const sessions = `s AS (SELECT * FROM sessions WHERE at >= ?1 AND (?2 = '' OR platform = ?2))`;
  const visits = `v AS (SELECT visits.* FROM visits JOIN sessions USING (session)
    WHERE visits.at >= ?1 AND (?2 = '' OR platform = ?2) AND (?3 = 0 OR first = 1))`;
  const ofSessions = (sql: string) => db.prepare(sql).bind(since, platform);
  const q = (sql: string) => db.prepare(sql).bind(since, platform, Number(first));
  const median = (rank: string, count: string, value: string): string =>
    `AVG(CASE WHEN ${rank} IN ((${count} + 1) / 2, (${count} + 2) / 2) THEN ${value} END)`;

  const day = `strftime('${days > 90 ? '%Y-%m' : '%Y-%m-%d'}', at, 'unixepoch')`;

  const answers = await db.batch([
    ofSessions(`WITH ${sessions} SELECT TOTAL(page = 'game') AS game, TOTAL(page = 'redirect') AS redirect, TOTAL(page = 'about') AS about FROM s`),
    q(`WITH ${visits} SELECT COUNT(DISTINCT session) AS played, COUNT(*) AS visits, SUM(seconds) AS seconds,
         SUM(moves) AS moves, SUM(solved) AS solved FROM v`),
    q(`WITH ${visits}, r AS (SELECT *,
         COUNT(*) OVER (PARTITION BY room) AS n, COUNT(solution) OVER (PARTITION BY room) AS wins,
         ROW_NUMBER() OVER (PARTITION BY room ORDER BY seconds) AS bySeconds,
         ROW_NUMBER() OVER (PARTITION BY room ORDER BY moves) AS byMoves,
         ROW_NUMBER() OVER (PARTITION BY room ORDER BY solution IS NULL, solution) AS bySolution FROM v)
       SELECT room, n, SUM(seconds) AS total, ${median('bySeconds', 'n', 'seconds')} AS seconds,
         ${median('byMoves', 'n', 'moves')} AS moves, ${median('bySolution', 'wins', 'solution')} AS solution,
         MIN(solution) AS best, wins, AVG(undos) AS undos, AVG(restarts) AS restarts, AVG(deaths) AS deaths
       FROM r GROUP BY room ORDER BY room`),
    q(`WITH ${sessions}, ${visits}, d AS (
         SELECT ${day} AS day, page = 'game' AS game, page = 'redirect' AS redirect, page = 'about' AS about, NULL AS session, 0 AS seconds FROM s
         UNION ALL SELECT ${day}, 0, 0, 0, session, seconds FROM v)
       SELECT day, SUM(game) AS game, SUM(redirect) AS redirect, SUM(about) AS about, COUNT(DISTINCT session) AS played, SUM(seconds) AS seconds
       FROM d GROUP BY day ORDER BY day`),
    q(`WITH ${visits}, l AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY session ORDER BY seq DESC) AS last FROM v)
       SELECT room, COUNT(*) AS n FROM l WHERE last = 1 AND solved = 0 GROUP BY room ORDER BY n DESC, room LIMIT 10`),
    ofSessions(`WITH ${sessions} SELECT country AS name, COUNT(*) AS n FROM s GROUP BY name ORDER BY n DESC, name LIMIT 10`),
    ofSessions(`WITH ${sessions} SELECT referrer AS name, COUNT(*) AS n FROM s GROUP BY name ORDER BY n DESC, name LIMIT 10`),
    ofSessions(`WITH ${sessions} SELECT CASE page WHEN 'redirect' THEN 'iPhone or iPad' ELSE platform || CASE touch WHEN 1 THEN ', touch' ELSE ', mouse' END END AS name, COUNT(*) AS n
       FROM s GROUP BY name ORDER BY n DESC, name LIMIT 10`),
  ]);
  const [opened, totals, rooms, daily, quits, countries, referrers, devices] = answers.map((a) => a.results) as [
    Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[],
  ];
  const t = totals[0] ?? {};

  const tile = (label: string, value: string): string => `<div class="tile"><b>${esc(value)}</b>${esc(label)}</div>`;
  const link = (label: string, change: Record<string, string>, on: boolean): string => {
    const p = new URLSearchParams({ days: String(days), platform, first: first ? '1' : '', ...change });
    return `<a href="?${esc(p)}"${on ? ' class="on"' : ''}>${esc(label)}</a>`;
  };
  const list = (title: string, rows: readonly Row[], name: (r: Row) => string): string =>
    `<section><h2>${esc(title)}</h2><table>${rows.map((r) => `<tr><td>${esc(name(r))}</td><td class="n">${num(r.n)}</td></tr>`).join('') || '<tr><td>Nothing yet</td></tr>'}</table></section>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Fish Fillets statistics</title><style>
:root { color-scheme: light dark; --line: color-mix(in srgb, currentColor 18%, transparent); --bar: #2a8fa8; }
body { font: 15px/1.45 system-ui, sans-serif; max-width: 1180px; margin: 0 auto; padding: 1.5rem; font-variant-numeric: tabular-nums; }
h1 { font-size: 1.4rem; } h2 { font-size: 1rem; margin: 2rem 0 .5rem; }
nav { display: flex; flex-wrap: wrap; gap: .25rem 1.5rem; } nav a { margin-right: .6rem; color: inherit; } nav .on { font-weight: 700; text-decoration: none; }
.tiles { display: flex; flex-wrap: wrap; gap: 1rem 2.5rem; margin-top: 1.5rem; } .tile b { display: block; font-size: 1.6rem; }
.scroll { overflow-x: auto; } table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: .3rem .6rem; border-bottom: 1px solid var(--line); white-space: nowrap; } .n { text-align: right; }
.bar { background: var(--bar); height: .6rem; border-radius: 2px; min-width: 1px; } .stack { display: flex; }
.stack i, .key { height: .6rem; background: var(--bar); } .key { display: inline-block; width: .6rem; margin: 0 .3rem 0 .7rem; } .key:first-child { margin-left: 0; } i.redirect, .key.redirect { background: #e0a030; } i.about, .key.about { background: #8a8f98; }
.lists { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 0 2rem; }
</style></head><body>
<h1>Fish Fillets statistics</h1>
<nav><span>${RANGES.map((d) => link(`${d} days`, { days: String(d) }, d === days)).join('')}</span>
<span>${['', ...PLATFORMS].map((p) => link(p || 'all platforms', { platform: p }, p === platform)).join('')}</span>
<span>${link('all visits', { first: '' }, !first)}${link('rooms new to the player', { first: '1' }, first)}</span></nav>
<div class="tiles">${[
    tile('game opened', String(num(opened[0]?.game))),
    tile('iPhone or iPad sent to About', String(num(opened[0]?.redirect))),
    tile('About page opened', String(num(opened[0]?.about))),
    tile('sittings with a room played', String(num(t.played))),
    tile('played in total', duration(num(t.seconds))),
    tile('room visits', String(num(t.visits))),
    tile('moves', String(num(t.moves))),
    tile('rooms solved', String(num(t.solved))),
  ].join('')}</div>
<h2>Rooms</h2><div class="scroll"><table><tr><th>Room</th><th class="n">Visits</th><th class="n">Total time</th><th></th><th class="n">Median time</th><th class="n">Median moves</th><th class="n">Solved</th><th class="n">Median solution</th><th class="n">Best</th><th class="n">Undos</th><th class="n">Restarts</th><th class="n">Deaths</th></tr>${roomRows(rooms)}</table></div>
<p>Time, moves, undos, restarts and deaths are per visit. Moves include those undone or restarted away; the solution is what remained when the room was solved.</p>
<h2>By ${days > 90 ? 'month' : 'day'} (UTC)</h2><div class="scroll"><table><tr><th></th><th class="n">Game opened</th><th class="n">iPhone or iPad</th><th class="n">About page</th><th><span class="key game"></span>game <span class="key redirect"></span>iPhone or iPad <span class="key about"></span>About</th><th class="n">Sittings</th><th class="n">Time played</th></tr>${dayRows(daily)}</table></div>
<div class="lists">${[
    list('Stopped playing in (last room, unsolved)', quits, (r) => roomName(num(r.room))),
    list('Countries', countries, (r) => String(r.name) || 'unknown'),
    list('Came from', referrers, (r) => String(r.name) === 'fishfillets.net' ? 'our own pages' : String(r.name) || 'directly'),
    list('Devices', devices, (r) => String(r.name)),
  ].join('')}</div>
</body></html>`;
}

function roomName(room: number): string {
  return `${room}. ${ROOMS[room - 1]?.en ?? ''}`;
}

function bar(value: number, max: number): string {
  return `<div class="bar" style="width:${max > 0 ? ((value / max) * 100).toFixed(1) : 0}%"></div>`;
}

function roomRows(rows: readonly Row[]): string {
  const max = Math.max(0, ...rows.map((r) => num(r.total)));
  const cell = (v: string | number): string => `<td class="n">${v}</td>`;
  return rows
    .map((r) => {
      const solved = num(r.wins) > 0;
      return `<tr><td>${esc(roomName(num(r.room)))}</td>${cell(num(r.n))}${cell(duration(num(r.total)))}<td style="width:14%">${bar(num(r.total), max)}</td>${cell(duration(num(r.seconds)))}${cell(Math.round(num(r.moves)))}${cell(`${Math.round((num(r.wins) / num(r.n)) * 100)} %`)}${cell(solved ? Math.round(num(r.solution)) : '–')}${cell(solved ? num(r.best) : '–')}${cell(num(r.undos).toFixed(1))}${cell(num(r.restarts).toFixed(1))}${cell(num(r.deaths).toFixed(1))}</tr>`;
    })
    .join('');
}

function dayRows(rows: readonly Row[]): string {
  const pages = ['game', 'redirect', 'about'] as const;
  const max = Math.max(1, ...rows.map((r) => pages.reduce((sum, p) => sum + num(r[p]), 0)));
  return rows
    .map((r) => {
      const parts = pages.map((p) => `<i class="${p}" style="width:${((num(r[p]) / max) * 100).toFixed(1)}%"></i>`).join('');
      return `<tr><td>${esc(r.day)}</td>${pages.map((p) => `<td class="n">${num(r[p])}</td>`).join('')}<td style="width:45%"><div class="stack">${parts}</div></td><td class="n">${num(r.played)}</td><td class="n">${duration(num(r.seconds))}</td></tr>`;
    })
    .join('');
}
