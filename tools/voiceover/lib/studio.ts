/**
 * `vo studio`: go through the lines one by one, listen to the Czech and the English as the game
 * will play it (cave reverb included), and either approve the take or ask for a correction:
 *
 *  - another take  same tags, new generation (only the line and its neighbours are sent)
 *  - edit tags     change the delivery yourself; the line is regenerated with the new tags
 *  - acoustics     /acoustics: tune a room's reverb and echo for one speaker by ear (lib/acoustics.ts)
 *  - note          describe what is wrong ("annoyed, not cheerful"); `vo corrections` lists the
 *                  notes for whoever rewrites the tags. No generation, no credits.
 *
 * Decisions go straight to selected/NNN.json and script/NNN.json. Generation is capped per
 * action and by the account total (`--account-cap`), and only one runs at a time.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode, speechLevel } from './audio.js';
import { czechWav } from './czech.js';
import { Budget, subscription } from './eleven.js';
import { generateRoom, plain, roomLines } from './generate.js';
import { isApproved, isVoiceApproved } from './recipe.js';
import { acousticsRoutes } from './acoustics.js';
import { voiceRoutes } from './voiceStudio.js';
import { createHash } from 'node:crypto';
import { applyPost } from './reverb.js';
import { linePost } from './build.js';
import { loadCast, loadScript, loadSelected, saveScript, saveSelected, scriptedRooms, takeAudio } from './store.js';
import { roomCache, roomId } from './types.js';

/** The words of a tagged line, ignoring tags, case and punctuation — what a tag edit must not change. */
export const spokenWords = (tagged: string): string =>
  plain(tagged).toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9'\s]/g, ' ').split(/\s+/).filter(Boolean).join(' ');

const PAGE = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'studio.html');

/** The take as the game will play it: cached per take, built on first listen. */
function heard(room: number, line: string, take: string): string {
  const script = loadScript(room);
  const post = linePost(loadCast(), script, line);
  // Keyed by the settings too, so changing a room's acoustics re-renders what the studio plays.
  const key = createHash('sha256').update(JSON.stringify(post)).digest('hex').slice(0, 8);
  const out = join(roomCache(room), 'studio', `${line}.${take}.${key}.mp3`);
  if (!existsSync(out)) {
    const pcm = applyPost(decode(takeAudio(room, line, take)), post);
    encode(pcm, out);
    levels.set(out, speechLevel(pcm.data, pcm.rate));
  }
  return out;
}

/** Speech levels (dB, as `speechLevel`) of heard takes and Czech lines, by file. */
const levels = new Map<string, number>();
function levelOf(file: string): number {
  let v = levels.get(file);
  if (v === undefined) {
    const pcm = decode(file, 22050);
    levels.set(file, (v = speechLevel(pcm.data, pcm.rate)));
  }
  return Math.round(v * 10) / 10;
}

/** Lines of a room in play order (first scene they appear in), with everything the page shows. */
function lines(room: number): unknown[] {
  const script = loadScript(room);
  const sel = loadSelected(room);
  const cast = loadCast();
  const info = new Map(roomLines(room).map((i) => [i.line, i]));
  const order = [...new Set(script.scenes.flatMap((s) => s.lines))].filter((l) => info.get(l)?.state !== 'original');
  return order.map((line) => {
    const l = script.lines[line]!;
    const i = info.get(line)!;
    const s = sel[line];
    return {
      room, line, speaker: l.speaker, voiceApproved: isVoiceApproved(cast.voices[l.speaker]), cz: l.cz, text: l.text, tagged: l.tagged, note: l.note ?? '', czSec: l.czSec, unchecked: !!l.unchecked, gainDb: l.gainDb ?? 0,
      scene: script.scenes.find((x) => x.lines.includes(line))!.id,
      state: i.state, approved: isApproved(s, i.recipe), selected: s?.take ?? null,
      retake: s?.retake?.note ?? null, correction: s?.correction?.note ?? null,
      takes: [...i.takes].reverse().map((t) => ({
        take: t.take, at: t.createdAt, dur: t.dur, fresh: t.recipe === i.recipe, check: t.check,
      })),
    };
  });
}

const lock: { busy: string | null } = { busy: null };

async function regenerate(room: number, line: string, perAction: number, accountCap: number): Promise<number> {
  const used = (await subscription()).character_count;
  if (used + perAction > accountCap) throw new Error(`account usage ${used} + up to ${perAction} would pass the cap ${accountCap} (start the studio with a higher --account-cap)`);
  const budget = new Budget(`studio ${roomId(room)} ${line}`, perAction);
  await budget.open();
  let failure: unknown = null;
  try {
    await generateRoom(room, budget, { lines: new Set([line]), maxAttempts: 2, dryRun: false });
  } catch (e) {
    failure = e;
  }
  const credits = await budget.close(); // record what was spent even when a request failed
  if (failure) throw failure;
  return credits;
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function file(res: ServerResponse, path: string): void {
  if (!existsSync(path)) return json(res, 404, { error: 'no audio' });
  res.writeHead(200, { 'Content-Type': path.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg', 'Content-Length': statSync(path).size });
  createReadStream(path).pipe(res);
}

export function studio(port: number, perAction: number, accountCap: number): void {
  createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const q = (k: string): string => u.searchParams.get(k) ?? '';
    const known = (room: number, line: string): boolean => scriptedRooms().includes(room) && line in loadScript(room).lines;
    void (async () => {
      try {
        if (await voiceRoutes(u, req, res, (c, b) => json(res, c, b), (f) => file(res, f), { perAction, accountCap, lock })) return;
        if (await acousticsRoutes(u, req, (c, b) => json(res, c, b), (f) => file(res, f),
          (html) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); })) return;
        if (req.method === 'GET') {
          if (u.pathname === '/dark.css') return res.writeHead(200, { 'Content-Type': 'text/css' }), res.end(readFileSync(join(PAGE, '..', 'dark.css')));
          if (u.pathname === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            return res.end(readFileSync(PAGE));
          }
          if (u.pathname === '/api/rooms') {
            return json(res, 200, scriptedRooms().map((room) => {
              const sel = loadSelected(room);
              const info = roomLines(room).filter((i) => i.state !== 'original');
              return { room, name: loadScript(room).name, total: info.length,
                approved: info.filter((i) => isApproved(sel[i.line], i.recipe)).length };
            }));
          }
          if (u.pathname === '/api/lines') return json(res, 200, { busy: lock.busy, lines: lines(Number(q('room'))) });
          const room = Number(q('room'));
          const line = q('line');
          if (!known(room, line)) return json(res, 404, { error: 'unknown line' });
          if (u.pathname === '/audio/cz') return loadScript(room).lines[line]!.added ? json(res, 404, { error: 'an added line has no Czech recording' }) : file(res, czechWav(room, line));
          if (u.pathname === '/api/level') {
            // The in-game take as heard (all post-processing and the line's own trim), and the Czech line.
            const take = loadSelected(room)[line]?.take;
            const en = take && existsSync(takeAudio(room, line, take)) ? levelOf(heard(room, line, take)) : null;
            const cz = (() => { try { return levelOf(czechWav(room, line)); } catch { return null; } })();
            return json(res, 200, { line, en, cz });
          }
          if (u.pathname === '/audio/take') {
            const take = q('take');
            if (!/^[0-9a-f]{6,16}$/.test(take) || !existsSync(takeAudio(room, line, take))) return json(res, 404, { error: 'no take' });
            return file(res, heard(room, line, take));
          }
          return json(res, 404, { error: 'unknown' });
        }
        let raw = '';
        for await (const c of req) raw += String(c);
        const b = JSON.parse(raw || '{}') as { room: number; line: string; lines?: string[]; take?: string; tagged?: string; note?: string; db?: number };
        if (u.pathname === '/api/approve-many') {
          // Approves the take each line already plays in the game, and only where that take is
          // current and passed the check; anything else (and lines the check cannot hear) is skipped
          // and has to be decided one by one.
          if (!b.lines?.length || !b.lines.every((l) => known(b.room, l))) return json(res, 400, { error: 'unknown lines' });
          const states = new Map(roomLines(b.room).map((i) => [i.line, i.state]));
          const script = loadScript(b.room);
          const all = loadSelected(b.room);
          const at = new Date().toISOString();
          const done: string[] = [];
          for (const l of b.lines) if (states.get(l) === 'ok' && all[l] && !script.lines[l]!.unchecked) { all[l]!.approved = at; done.push(l); }
          saveSelected(b.room, all);
          return json(res, 200, { ok: true, approved: done.length, skipped: b.lines.filter((l) => !done.includes(l)) });
        }
        if (!known(b.room, b.line)) return json(res, 404, { error: 'unknown line' });
        const sel = loadSelected(b.room);
        const cur = sel[b.line];
        const now = new Date().toISOString();
        switch (u.pathname) {
          case '/api/approve': {
            const t = roomLines(b.room).find((i) => i.line === b.line)?.takes.find((x) => x.take === b.take);
            if (!t) return json(res, 400, { error: 'unknown take' });
            sel[b.line] = { take: t.take, recipe: t.recipe, approved: now };
            break;
          }
          case '/api/unapprove':
            if (cur) delete cur.approved;
            break;
          case '/api/gain': {
            // Loudness only: the take and its approval stay as they are.
            const script = loadScript(b.room);
            const db = Math.round(Math.min(12, Math.max(-12, Number(b.db) || 0)) * 2) / 2;
            if (db) script.lines[b.line]!.gainDb = db;
            else delete script.lines[b.line]!.gainDb;
            saveScript(script);
            return json(res, 200, { ok: true, gainDb: db });
          }
          case '/api/note':
            if (!cur) return json(res, 400, { error: 'nothing selected yet' });
            if (b.note?.trim()) cur.correction = { note: b.note.trim(), at: now };
            else delete cur.correction;
            break;
          case '/api/another':
          case '/api/tags': {
            if (lock.busy) return json(res, 409, { error: `busy: ${lock.busy}` });
            const sp = loadScript(b.room).lines[b.line]!.speaker;
            if (!isVoiceApproved(loadCast().voices[sp])) return json(res, 400, { error: `the voice of "${sp}" is not approved yet — approve or change it on the Voices page first` });
            if (u.pathname === '/api/tags') {
              const script = loadScript(b.room);
              const l = script.lines[b.line]!;
              const tagged = (b.tagged ?? '').trim();
              if (spokenWords(tagged) !== spokenWords(l.tagged)) return json(res, 400, { error: 'only tags, punctuation and CAPS may change — the words must stay: ' + plain(l.tagged) });
              l.note = `${l.note ? l.note + ' | ' : ''}${now.slice(0, 10)} studio: tags "${l.tagged}" -> "${tagged}"`;
              l.tagged = tagged;
              saveScript(script);
            }
            sel[b.line] = { ...(cur ?? { take: '', recipe: '' }), retake: { note: u.pathname === '/api/tags' ? 'tags edited in the studio' : 'another take (studio)', at: now } };
            delete sel[b.line]!.approved;
            saveSelected(b.room, sel);
            lock.busy = `generating ${b.line}`;
            try {
              const credits = await regenerate(b.room, b.line, perAction, accountCap);
              return json(res, 200, { ok: true, credits });
            } finally {
              lock.busy = null;
            }
          }
          default:
            return json(res, 404, { error: 'unknown' });
        }
        saveSelected(b.room, sel);
        json(res, 200, { ok: true });
      } catch (e) {
        json(res, 500, { error: (e as Error).message });
      }
    })();
  }).listen(port, '127.0.0.1', () => console.log(`studio: http://localhost:${port}/  (per action ≤ ${perAction} credits, account cap ${accountCap})`));
}
