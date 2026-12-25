/**
 * The studio's Acoustics page (/acoustics): tune a room's sound for one speaker by ear, the
 * reverb and an echo (delay, level, repeats, tone) and a loudspeaker band-limit, then save it into
 * the room script's `post` (see postFor in reverb.ts). Previews are rendered by applyPost, the
 * same code `vo build`/`vo pack` use, so what is heard here is what the game will play.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { decode, encode } from './audio.js';
import { packRoom } from './pack.js';
import { czechLevel } from './build.js';
import { applyPost, postFor } from './reverb.js';
import { loadCast, loadScript, loadSelected, saveScript, scriptedRooms, takeAudio } from './store.js';
import { roomCache, type PostSpec } from './types.js';

const PAGE = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'acoustics.html');

/** Every setting the page can change, with its allowed range; anything else in a request is ignored. */
const RANGES: Record<Exclude<keyof PostSpec, 'matchDb' | 'matchCzech'>, [number, number]> = {
  rt60: [0.1, 6], wet: [0, 2], endTrimDb: [20, 60], fadeMs: [10, 300],
  echoMs: [0, 1500], echoGain: [0, 1], echoFeedback: [0, 0.9], echoToneHz: [0, 11000], highpassHz: [0, 2000], lowpassHz: [0, 11000], robotHz: [0, 200], robotMix: [0, 1], pitchSemitones: [-12, 12], gainDb: [-12, 12],
};

function clean(p: Record<string, unknown>): Partial<PostSpec> {
  const out: Partial<PostSpec> = {};
  for (const [k, [lo, hi]] of Object.entries(RANGES) as Array<[Exclude<keyof PostSpec, 'matchDb' | 'matchCzech'>, [number, number]]>) {
    const v = p[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(hi, Math.max(lo, v));
  }
  if (typeof p.matchCzech === 'boolean') out.matchCzech = p.matchCzech;
  return out;
}

/** What a speaker has without any room override: the cast default and the voice's own. */
const basePost = (speaker: string): PostSpec => {
  const cast = loadCast();
  return { ...cast.post, ...cast.voices[speaker]?.post };
};

function roomInfo(room: number): unknown {
  const script = loadScript(room);
  const sel = loadSelected(room);
  const cast = loadCast();
  const speakers = [...new Set(Object.values(script.lines).map((l) => l.speaker))].filter((sp) => !cast.voices[sp]?.original);
  return {
    room, name: script.name, note: script.postNote ?? '',
    speakers: speakers.map((sp) => ({
      speaker: sp, base: basePost(sp), saved: postFor(cast, script, sp), override: script.post?.[sp] ?? null,
      lines: Object.entries(script.lines).filter(([id, l]) => l.speaker === sp && sel[id] && existsSync(takeAudio(room, id, sel[id]!.take)))
        .map(([id, l]) => ({ line: id, text: l.text, cz: l.cz })),
    })).filter((s) => s.lines.length),
  };
}

type Send = (code: number, body: unknown) => void;

export async function acousticsRoutes(u: URL, req: IncomingMessage, send: Send, sendFile: (path: string) => void,
  sendPage: (html: Buffer) => void): Promise<boolean> {
  if (u.pathname === '/acoustics') return sendPage(readFileSync(PAGE)), true;
  if (!u.pathname.startsWith('/api/acoustics')) return false;
  if (req.method === 'GET') {
    const room = Number(u.searchParams.get('room'));
    if (!scriptedRooms().includes(room)) return send(404, { error: 'unknown room' }), true;
    return send(200, roomInfo(room)), true;
  }
  let raw = '';
  for await (const c of req) raw += String(c);
  const b = JSON.parse(raw || '{}') as { room: number; line?: string; speaker?: string; post?: Record<string, unknown>; note?: string };
  if (!scriptedRooms().includes(b.room)) return send(404, { error: 'unknown room' }), true;
  const script = loadScript(b.room);
  if (u.pathname === '/api/acoustics/preview') {
    const l = b.line ? script.lines[b.line] : undefined;
    const sel = b.line ? loadSelected(b.room)[b.line] : undefined;
    if (!l || !sel) return send(404, { error: 'unknown line' }), true;
    const own = { ...basePost(l.speaker), ...clean(b.post ?? {}), ...l.post };
    if (l.gainDb) own.gainDb = (own.gainDb ?? 0) + l.gainDb; // the line's own trim, as postFor adds it
    const post = { ...own, matchDb: own.matchCzech ? czechLevel(b.room, b.line!) : undefined };
    const key = createHash('sha256').update(JSON.stringify([sel.take, post])).digest('hex').slice(0, 12);
    const out = join(roomCache(b.room), 'acoustics', `${b.line}.${key}.mp3`);
    if (!existsSync(out) || statSync(out).size === 0) encode(applyPost(decode(takeAudio(b.room, b.line!, sel.take)), post), out);
    return sendFile(out), true;
  }
  if (u.pathname === '/api/acoustics/save') {
    const sp = b.speaker ?? '';
    if (!Object.values(script.lines).some((l) => l.speaker === sp)) return send(400, { error: 'no such speaker in this room' }), true;
    // Only what differs from the speaker's usual sound is stored, so the room file says what is special about it.
    const base = basePost(sp) as unknown as Record<string, number | boolean | undefined>;
    const want = clean(b.post ?? {}) as Record<string, number | boolean>;
    const override = Object.fromEntries(Object.entries(want).filter(([k, v]) => base[k] !== v && !(!v && base[k] === undefined)));
    script.post = { ...script.post };
    if (Object.keys(override).length) script.post[sp] = override;
    else delete script.post[sp];
    if (!Object.keys(script.post).length) delete script.post;
    if (b.note !== undefined) {
      if (b.note.trim()) script.postNote = b.note.trim();
      else delete script.postNote;
    }
    saveScript(script);
    return send(200, { ok: true, override }), true;
  }
  if (u.pathname === '/api/acoustics/pack') {
    const r = packRoom(b.room);
    return send(200, { ok: true, english: r.english }), true;
  }
  return send(404, { error: 'unknown' }), true;
}
