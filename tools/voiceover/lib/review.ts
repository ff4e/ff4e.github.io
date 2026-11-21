/**
 * `vo review`: a local page to listen and decide. Per line: the Czech original, the selected
 * take, every other candidate (newest first, stale ones marked), buttons to select a take or ask
 * for a retake. Decisions are written straight to selected/NNN.json; nothing is generated here.
 */
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, relative, resolve, sep } from 'node:path';
import { builtLine } from './build.js';
import { czechWav } from './czech.js';
import { plain, roomLines } from './generate.js';
import { loadCast, loadScript, loadSelected, readJson, saveSelected, scriptedRooms, takeAudio } from './store.js';
import { CACHE_DIR, roomCache, roomId } from './types.js';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const url = (file: string): string => `/file?p=${encodeURIComponent(relative(CACHE_DIR, file))}`;
const audio = (file: string): string => (existsSync(file) ? `<audio controls preload="none" src="${url(file)}"></audio>` : '<i>—</i>');

const STYLE = `body{font:14px -apple-system,sans-serif;margin:20px;max-width:1500px}table{border-collapse:collapse;width:100%;margin-bottom:24px}
td,th{border:1px solid #ddd;padding:6px;vertical-align:top}td:first-child{min-width:300px}th{background:#f4f4f4;text-align:left}audio{width:220px;height:30px}
.tag{font-family:ui-monospace,monospace;font-size:12px;background:#fff6e5;color:#7a3e00;padding:2px}.cz{color:#666;font-style:italic}
.st{font-weight:600;padding:1px 5px;border-radius:4px}.ok{background:#d9f2d9}.missing,.stale,.failing{background:#fbd5d5}.retake,.retake-ready{background:#fde9b8}
.cand{border-top:1px dashed #ddd;padding:3px 0;font-size:12px}.old{opacity:.45}.fail{color:#b00}button{font-size:12px}`;

const SCRIPT = `async function post(p,b){const r=await fetch(p,{method:'POST',body:JSON.stringify(b)});if(!r.ok)alert(await r.text());else location.reload()}
function sel(room,line,take){post('/api/select',{room,line,take})}
function retake(room,line){const note=prompt('What is wrong with '+line+'? (saved with the request)');if(note!==null)post('/api/retake',{room,line,note})}
function unretake(room,line){post('/api/unretake',{room,line})}`;

function roomPage(room: number): string {
  const cast = loadCast();
  const script = loadScript(room);
  const sel = loadSelected(room);
  const info = new Map(roomLines(room, cast, script).map((i) => [i.line, i]));
  const seen = new Set<string>();
  const ing = (lang: string): string => audio(join(roomCache(room), 'build', `_ingame_${lang}.mp3`));
  let html = `<h1>${roomId(room)} ${esc(script.name)}</h1><p><a href="/">all rooms</a> · in-game pacing (after <code>vo build ${room}</code>): Czech ${ing('cz')} English ${ing('en')}</p>`;
  for (const scene of script.scenes) {
    html += `<h2>${esc(scene.id)}</h2><table><tr><th>line</th><th>Czech</th><th>selected</th><th>candidates</th></tr>`;
    for (const line of scene.lines) {
      const l = script.lines[line]!;
      const i = info.get(line)!;
      const s = sel[line];
      const repeat = seen.has(line) ? ' <small>(also in an earlier scene)</small>' : '';
      seen.add(line);
      const cands = [...i.takes].reverse().map((t) => {
        const fresh = t.recipe === i.recipe;
        const chk = t.check ? (t.check.ok ? 'check ok' : `<span class="fail">check failed: ${esc(t.check.reason ?? '')} — “${esc(t.check.asr)}”</span>`) : 'unchecked';
        const mine = s?.take === t.take ? ' <b>(selected)</b>' : ` <button onclick="sel(${room},'${line}','${t.take}')">use this</button>`;
        return `<div class="cand ${fresh ? '' : 'old'}">${audio(takeAudio(room, line, t.take))} ${t.take} · ${t.createdAt.slice(0, 16)} · ${t.dur}s · ${chk}${fresh ? '' : ' · older recipe'}${mine}</div>`;
      }).join('');
      const built = existsSync(builtLine(room, line)) ? `<div>with reverb: ${audio(builtLine(room, line))}</div>` : '';
      const rt = s?.retake ? `<div>retake asked: “${esc(s.retake.note)}” <button onclick="unretake(${room},'${line}')">cancel</button></div>` : `<button onclick="retake(${room},'${line}')">ask for retake</button>`;
      html += `<tr><td><b>${esc(line)}</b>${repeat}<br>${esc(l.speaker)} <span class="st ${i.state}">${i.state}</span>
        <div class="cz">${esc(l.cz)}</div><div>${esc(plain(l.tagged))}</div><div class="tag">${esc(l.tagged)}</div>${l.note ? `<small>${esc(l.note)}</small>` : ''}</td>
        <td>${audio(czechWav(room, line))}<br>${l.czSec}s</td>
        <td>${s ? audio(takeAudio(room, line, s.take)) + built + (s.auto ? '<small>auto-selected</small>' : '') : '—'}<div>${rt}</div></td><td>${cands}</td></tr>`;
    }
    html += '</table>';
  }
  return html;
}

function indexPage(): string {
  let html = '<h1>English voice-over review</h1><table><tr><th>room</th><th>lines</th><th>ok</th><th>needs attention</th></tr>';
  for (const room of scriptedRooms()) {
    const info = roomLines(room);
    const bad = info.filter((i) => i.state !== 'ok');
    html += `<tr><td><a href="/room/${room}">${roomId(room)} ${esc(loadScript(room).name)}</a></td><td>${info.length}</td><td>${info.length - bad.length}</td><td>${bad.map((b) => `${b.line} (${b.state})`).join(', ')}</td></tr>`;
  }
  html += '</table><h2>Voice designs</h2>';
  const vdir = join(CACHE_DIR, 'voices');
  for (const sp of existsSync(vdir) ? readdirSync(vdir) : []) {
    for (const run of readdirSync(join(vdir, sp)).sort().reverse()) {
      const f = join(vdir, sp, run, 'design.json');
      if (!existsSync(f)) continue;
      const d = readJson<{ description: string; previews: Array<{ k: number; file: string; f0: number | null }> }>(f);
      html += `<p><b>${esc(sp)}</b> ${run}: ${esc(d.description)}<br>` + d.previews.map((p) =>
        `#${p.k} (${p.f0 ?? '?'} Hz) ${audio(p.file)} <code>vo voice pick ${sp} ${run} ${p.k}</code>`).join('<br>') + '</p>';
    }
  }
  return html;
}

export function serve(port: number): void {
  createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const send = (code: number, body: string, type = 'text/html; charset=utf-8'): void => { res.writeHead(code, { 'Content-Type': type }); res.end(body); };
    try {
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (c: Buffer) => (body += c));
        req.on('end', () => {
          try {
            const b = JSON.parse(body) as { room: number; line: string; take?: string; note?: string };
            const sel = loadSelected(b.room);
            if (u.pathname === '/api/select') {
              const t = roomLines(b.room).find((i) => i.line === b.line)?.takes.find((x) => x.take === b.take);
              if (!t) return send(400, 'unknown take');
              sel[b.line] = { take: t.take, recipe: t.recipe };
            } else if (u.pathname === '/api/retake') {
              sel[b.line] = { ...(sel[b.line] ?? { take: '', recipe: '' }), retake: { note: b.note ?? '', at: new Date().toISOString() } };
            } else if (u.pathname === '/api/unretake' && sel[b.line]) {
              delete sel[b.line]!.retake;
            } else return send(404, 'unknown');
            saveSelected(b.room, sel);
            send(200, 'ok', 'text/plain');
          } catch (e) { send(500, String(e), 'text/plain'); }
        });
        return;
      }
      if (u.pathname === '/file') {
        const p = resolve(CACHE_DIR, u.searchParams.get('p') ?? '');
        if (!p.startsWith(resolve(CACHE_DIR) + sep) || !existsSync(p)) return send(404, 'not found');
        res.writeHead(200, { 'Content-Type': p.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg', 'Content-Length': statSync(p).size });
        createReadStream(p).pipe(res);
        return;
      }
      const m = /^\/room\/(\d+)$/.exec(u.pathname);
      const body = m ? roomPage(Number(m[1])) : indexPage();
      send(200, `<!doctype html><meta charset="utf-8"><title>voice-over review</title><style>${STYLE}</style><script>${SCRIPT}</script>${body}`);
    } catch (e) { send(500, `<pre>${esc(String((e as Error).stack ?? e))}</pre>`); }
  }).listen(port, '127.0.0.1', () => console.log(`review: http://localhost:${port}/`));
}
