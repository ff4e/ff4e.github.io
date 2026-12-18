/**
 * The voice studio (`vo studio`, page /voices): hear a character's voice before any of its lines
 * are generated, and approve it or change it.
 *
 * For each voice: the Czech actor on a few of the character's lines, the design previews, and
 * samples — the voice speaking the character's own lines (its existing takes where there are
 * any, otherwise a few short generations). Then:
 *  - approve          the voice's lines may be generated (`generate` holds them back until then)
 *  - approve-many     the same for several voices at once (ticked in the side list)
 *  - note             what should change, for whoever designs the next version; free
 *  - design again     three new previews from an edited description; "use this one" makes it the
 *                     voice (version + 1: its lines turn stale and need approval again)
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode } from './audio.js';
import { Budget, createVoice, deleteVoice, dialogue, subscription } from './eleven.js';
import { lineRecipe, isVoiceApproved } from './recipe.js';
import { applyPost } from './reverb.js';
import { czechLevel } from './build.js';
import { loadCast, loadScript, loadSelected, loadTakes, readJson, saveCast, scriptedRooms, takeAudio, writeJson } from './store.js';
import { CACHE_DIR } from './types.js';
import { designVoice, ensureVoices, pickVoice } from './voices.js';

const PAGE = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'voices.html');
const SAMPLES_PER_VOICE = 3;

export interface StudioOptions { perAction: number; accountCap: number; lock: { busy: string | null } }

const voiceDir = (speaker: string): string => join(CACHE_DIR, 'voices', speaker);
const sampleDir = (speaker: string, version: number): string => join(voiceDir(speaker), 'samples', `v${version}`);
const SAFE = /^[a-z0-9][a-z0-9._-]*$/i;

/** Every line of a character, in room and script order. */
function linesOf(speaker: string): Array<{ room: number; line: string; cz: string; text: string; tagged: string }> {
  const out: Array<{ room: number; line: string; cz: string; text: string; tagged: string }> = [];
  for (const room of scriptedRooms()) {
    const script = loadScript(room);
    const order = [...new Set([...script.scenes.flatMap((s) => s.lines), ...Object.keys(script.lines)])];
    for (const line of order) {
      const l = script.lines[line];
      if (l?.speaker === speaker) out.push({ room, line, cz: l.cz, text: l.text, tagged: l.tagged });
    }
  }
  return out;
}

interface Design {
  run: string; description: string;
  previews: Array<{ k: number; generatedVoiceId: string; f0: number | null; samples?: Array<{ line: string; text: string }> }>;
}

/** Samples of a design preview that is not the voice yet (see makeCandidateSamples). */
const candidateDir = (speaker: string, run: string, k: number): string => join(voiceDir(speaker), run, `samples-${k}`);

function designs(speaker: string): Design[] {
  const dir = voiceDir(speaker);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((r) => existsSync(join(dir, r, 'design.json'))).sort().reverse()
    .map((run) => {
      const d = { run, ...readJson<Omit<Design, 'run'>>(join(dir, run, 'design.json')) };
      for (const p of d.previews) {
        const cd = candidateDir(speaker, run, p.k);
        if (existsSync(cd)) p.samples = readdirSync(cd).filter((f) => f.endsWith('.json')).sort()
          .map((f) => readJson<{ line: string; text: string }>(join(cd, f))).map((m) => ({ line: m.line, text: m.text }));
      }
      return d;
    });
}

/** Samples of the current version: its existing selected takes first, then generated samples. */
function samples(speaker: string): Array<{ kind: 'take' | 'sample'; room: number; line: string; take?: string; text: string }> {
  const cast = loadCast();
  const v = cast.voices[speaker]!;
  const out: Array<{ kind: 'take' | 'sample'; room: number; line: string; take?: string; text: string }> = [];
  for (const l of linesOf(speaker)) {
    const sel = loadSelected(l.room)[l.line];
    if (!sel) continue;
    const t = loadTakes(l.room, l.line).find((x) => x.take === sel.take && x.voiceVersion === v.version && x.recipe === lineRecipe(cast, loadScript(l.room), l.line));
    if (t && existsSync(takeAudio(l.room, l.line, t.take))) out.push({ kind: 'take', room: l.room, line: l.line, take: t.take, text: l.text });
    if (out.length >= 4) break;
  }
  const dir = sampleDir(speaker, v.version);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const m = readJson<{ room: number; line: string; text: string }>(join(dir, f));
      if (!out.some((o) => o.line === m.line)) out.push({ kind: 'sample', room: m.room, line: m.line, text: m.text });
    }
  }
  return out;
}

export function voiceList(): unknown[] {
  const cast = loadCast();
  return Object.entries(cast.voices).map(([key, v]) => {
    const ls = linesOf(key);
    return {
      key, name: v.name, version: v.version, description: v.description, designText: v.designText, designSeed: v.designSeed,
      note: v.note ?? '', feedback: v.feedback?.note ?? null, original: v.original ?? null,
      approved: isVoiceApproved(v), generatedVoiceId: v.generatedVoiceId,
      rooms: [...new Set(ls.map((l) => l.room))], lineCount: ls.length,
      czech: ls.slice(0, 4).map((l) => ({ room: l.room, line: l.line, cz: l.cz, text: l.text })),
      designs: designs(key), samples: v.original ? [] : samples(key),
    };
  });
}

/** Short generations of the character's own lines in the current voice, longest lines first. */
async function makeSamples(speaker: string, budget: Budget): Promise<number> {
  const cast = loadCast();
  const v = cast.voices[speaker]!;
  const have = new Set(samples(speaker).map((s) => s.line));
  const todo = linesOf(speaker).filter((l) => !have.has(l.line)).sort((a, b) => b.text.length - a.text.length)
    .slice(0, Math.max(0, SAMPLES_PER_VOICE - have.size));
  await ensureVoices(cast, [speaker]);
  const dir = sampleDir(speaker, v.version);
  mkdirSync(dir, { recursive: true });
  for (const l of todo) {
    const r = await budget.spend(l.tagged.length, () => dialogue([{ text: l.tagged, voice_id: cast.voices[speaker]!.voiceId }], cast.model, cast.dialogue, 1));
    writeFileSync(join(dir, `${l.line}.mp3`), r.audio);
    writeJson(join(dir, `${l.line}.json`), { room: l.room, line: l.line, text: l.text, tagged: l.tagged, version: v.version, at: new Date().toISOString() });
  }
  return todo.length;
}

/**
 * Samples of a design PREVIEW before anyone switches to it: a throwaway account voice is created
 * from the preview, speaks a few of the character's lines, and is deleted again (one voice slot,
 * briefly). "use this one" later copies these samples to the new version.
 */
export async function makeCandidateSamples(speaker: string, run: string, k: number, budget: Budget, count = SAMPLES_PER_VOICE): Promise<number> {
  const cast = loadCast();
  const d = readJson<{ description: string; previews: Array<{ k: number; generatedVoiceId: string }> }>(join(voiceDir(speaker), run, 'design.json'));
  const p = d.previews.find((x) => x.k === k);
  if (!p) throw new Error(`no preview ${k} in ${run}`);
  const todo = linesOf(speaker).sort((a, b) => b.text.length - a.text.length).slice(0, count);
  const dir = candidateDir(speaker, run, k);
  mkdirSync(dir, { recursive: true });
  const voiceId = await createVoice(`FF4E candidate ${speaker}`, d.description, p.generatedVoiceId);
  try {
    for (const l of todo) {
      const r = await budget.spend(l.tagged.length, () => dialogue([{ text: l.tagged, voice_id: voiceId }], cast.model, cast.dialogue, 1));
      writeFileSync(join(dir, `${l.line}.mp3`), r.audio);
      writeJson(join(dir, `${l.line}.json`), { room: l.room, line: l.line, text: l.text, tagged: l.tagged, at: new Date().toISOString() });
    }
  } finally {
    await deleteVoice(voiceId);
  }
  return todo.length;
}

/** With the cave reverb, as the game will play it; built once per file. */
function heard(src: string, speaker: string, line: string): string {
  const cast = loadCast();
  // Matched to the Czech line's loudness, as the game and the line studio play it.
  const room = linesOf(speaker).find((l) => l.line === line)?.room;
  const own = { ...cast.post, ...cast.voices[speaker]?.post };
  const post = { ...own, matchDb: room === undefined || own.matchCzech === false ? undefined : czechLevel(room, line) };
  // Keyed by the settings, so a voice's own post-processing (e.g. a robot effect) is heard as soon as it changes.
  const key = createHash('sha256').update(JSON.stringify(post)).digest('hex').slice(0, 8);
  const out = src.replace(/\.mp3$/, `.heard-${key}.mp3`);
  if (!existsSync(out)) encode(applyPost(decode(src), post), out);
  return out;
}

async function guarded(opts: StudioOptions, label: string, maxCredits: number, fn: (b: Budget) => Promise<unknown>): Promise<number> {
  if (opts.lock.busy) throw new Error(`busy: ${opts.lock.busy}`);
  const used = (await subscription()).character_count;
  if (used + maxCredits > opts.accountCap) throw new Error(`account usage ${used} + up to ${maxCredits} would pass the cap ${opts.accountCap}`);
  opts.lock.busy = label;
  const b = new Budget(`voice studio: ${label}`, maxCredits);
  try {
    await b.open();
    let failure: unknown = null;
    try { await fn(b); } catch (e) { failure = e; }
    const credits = await b.close();
    if (failure) throw failure;
    return credits;
  } finally {
    opts.lock.busy = null;
  }
}

type Send = (code: number, body: unknown) => void;
type SendFile = (path: string) => void;

/** Handles /voices and its API; returns false for any other path. */
export async function voiceRoutes(u: URL, req: IncomingMessage, res: ServerResponse, send: Send, sendFile: SendFile, opts: StudioOptions): Promise<boolean> {
  const p = u.pathname;
  if (!(p === '/voices' || p.startsWith('/api/voice') || p === '/audio/voice')) return false;
  const q = (k: string): string => u.searchParams.get(k) ?? '';
  if (req.method === 'GET') {
    if (p === '/voices') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(readFileSync(PAGE));
    } else if (p === '/api/voices') send(200, { busy: opts.lock.busy, voices: voiceList() });
    else if (p === '/audio/voice') {
      const speaker = q('speaker');
      if (!(speaker in loadCast().voices)) return send(404, { error: 'unknown voice' }), true;
      if (q('kind') === 'preview') {
        const run = q('run');
        const k = q('k');
        if (!SAFE.test(run) || !/^\d$/.test(k)) return send(400, { error: 'bad preview' }), true;
        sendFile(join(voiceDir(speaker), run, `${k}.mp3`));
      } else if (q('kind') === 'sample') {
        const line = q('line');
        if (!SAFE.test(line)) return send(400, { error: 'bad sample' }), true;
        const f = join(sampleDir(speaker, loadCast().voices[speaker]!.version), `${line}.mp3`);
        sendFile(existsSync(f) ? heard(f, speaker, line) : f);
      } else if (q('kind') === 'candidate') {
        const run = q('run');
        const k = q('k');
        const line = q('line');
        if (!SAFE.test(run) || !/^\d$/.test(k) || !SAFE.test(line)) return send(400, { error: 'bad candidate' }), true;
        const f = join(candidateDir(speaker, run, Number(k)), `${line}.mp3`);
        sendFile(existsSync(f) ? heard(f, speaker, line) : f);
      } else send(400, { error: 'bad kind' });
    } else send(404, { error: 'unknown' });
    return true;
  }
  let raw = '';
  for await (const c of req) raw += String(c);
  const b = JSON.parse(raw || '{}') as { speaker: string; speakers?: string[]; note?: string; description?: string; text?: string; seed?: number; run?: string; k?: number };
  const cast = loadCast();
  if (p === '/api/voice/approve-many') {
    const list = b.speakers ?? [];
    const bad = list.filter((sp) => !cast.voices[sp] || cast.voices[sp]!.original);
    if (!list.length || bad.length) return send(400, { error: bad.length ? `cannot approve: ${bad.join(', ')}` : 'no voices' }), true;
    const at = new Date().toISOString();
    for (const sp of list) {
      const x = cast.voices[sp]!;
      x.approved = { version: x.version, at };
      delete x.feedback;
    }
    saveCast(cast);
    return send(200, { ok: true, approved: list.length }), true;
  }
  const v = cast.voices[b.speaker];
  if (!v) return send(404, { error: 'unknown voice' }), true;
  const now = new Date().toISOString();
  switch (p) {
    case '/api/voice/approve':
      v.approved = { version: v.version, at: now };
      delete v.feedback;
      saveCast(cast);
      return send(200, { ok: true }), true;
    case '/api/voice/unapprove':
      delete v.approved;
      saveCast(cast);
      return send(200, { ok: true }), true;
    case '/api/voice/note':
      if (b.note?.trim()) v.feedback = { note: b.note.trim(), at: now };
      else delete v.feedback;
      saveCast(cast);
      return send(200, { ok: true }), true;
    case '/api/voice/samples': {
      if (v.original) return send(400, { error: 'this character keeps its Czech recording' }), true;
      const credits = await guarded(opts, `samples ${b.speaker}`, opts.perAction, (bud) => makeSamples(b.speaker, bud));
      return send(200, { ok: true, credits }), true;
    }
    case '/api/voice/design': {
      const text = (b.text ?? '').trim();
      const description = (b.description ?? '').trim();
      if (text.length < 100 || text.length > 1000) return send(400, { error: `the preview text must be 100-1000 characters (now ${text.length})` }), true;
      if (description.length < 20) return send(400, { error: 'describe the voice' }), true;
      const seed = Number.isInteger(b.seed) ? b.seed! : Math.floor(Math.random() * 1_000_000);
      const credits = await guarded(opts, `design ${b.speaker}`, Math.max(opts.perAction, Math.ceil(text.length * 1.2) + 50),
        (bud) => designVoice(b.speaker, description, text, seed, bud));
      return send(200, { ok: true, credits }), true;
    }
    case '/api/voice/use': {
      if (!b.run || !SAFE.test(b.run) || !Number.isInteger(b.k)) return send(400, { error: 'bad preview' }), true;
      if (opts.lock.busy) return send(409, { error: `busy: ${opts.lock.busy}` }), true;
      opts.lock.busy = `switching ${b.speaker}`;
      try {
        const spec = await pickVoice(b.speaker, b.run, b.k!, true);
        // The preview's samples, if it has any, become the new version's samples.
        const cd = candidateDir(b.speaker, b.run, b.k!);
        if (existsSync(cd)) {
          const dst = sampleDir(b.speaker, spec.version);
          mkdirSync(dst, { recursive: true });
          for (const f of readdirSync(cd).filter((x) => !x.endsWith('.heard.mp3'))) cpSync(join(cd, f), join(dst, f));
        }
        return send(200, { ok: true, version: spec.version }), true;
      } finally {
        opts.lock.busy = null;
      }
    }
    default:
      return send(404, { error: 'unknown' }), true;
  }
}
