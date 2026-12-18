/**
 * Scene generation: one Text-to-Dialogue request per scene (the fish answer each other, which
 * per-line TTS cannot do), cut into per-line takes, each checked by local Whisper.
 *
 * Only what is needed is generated: a scene is sent when one of its lines has no usable take
 * with the current recipe, or a person asked for a retake. The other lines of that scene get
 * new candidate takes too, but their selection never changes behind anyone's back.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crowdMix, decode, encode, envelopeDb, quietRuns, seconds, slice, trimSilence } from './audio.js';
import { boundaries } from './cut.js';
import { createVoice, deleteVoice, dialogue, type Budget } from './eleven.js';
import { isVoiceApproved, lineRecipe, lineState, needsGeneration, sceneSeed, takeId, type LineState } from './recipe.js';
import { loadCast, loadScript, loadSelected, loadTakes, saveSelected, saveTake, takeAudio, writeJson } from './store.js';
import { roomCache, type Cast, type RoomScript, type Scene, type ScriptLine, type TakeMeta, type VoiceSpec } from './types.js';
import { ensureVoices } from './voices.js';
import { matchesText, normWord, transcribe, whisperAvailable, words } from './whisper.js';

/** The spoken words of a tagged line: tags removed. */
export const plain = (tagged: string): string => tagged.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

export interface LineInfo { line: string; state: LineState; recipe: string; takes: TakeMeta[]; needs: boolean }

export function roomLines(room: number, cast = loadCast(), script = loadScript(room)): LineInfo[] {
  const sel = loadSelected(room);
  return Object.keys(script.lines).map((line) => {
    const recipe = lineRecipe(cast, script, line);
    const takes = loadTakes(room, line);
    if (cast.voices[script.lines[line]!.speaker]?.original) return { line, state: 'original' as const, recipe, takes, needs: false };
    const state = lineState(sel[line], recipe, takes);
    return { line, state, recipe, takes, needs: needsGeneration(state, recipe, takes) };
  });
}

/**
 * Scenes that would be sent to cover `need`, in script order, with their size in characters.
 * A line that only needs a retake does not re-send a long scene: it gets a window of the line
 * and its neighbours, which keeps the exchange the line answers and costs a fraction.
 */
export function plannedScenes(script: RoomScript, need: ReadonlySet<string>, retakeOnly: ReadonlySet<string> = new Set()):
  Array<{ scene: Scene; chars: number }> {
  const left = new Set(need);
  const out: Array<{ scene: Scene; chars: number }> = [];
  const add = (scene: Scene): void => {
    scene.lines.forEach((l) => left.delete(l));
    out.push({ scene, chars: scene.lines.reduce((a, l) => a + script.lines[l]!.tagged.length, 0) });
  };
  for (const scene of script.scenes) {
    const here = scene.lines.filter((l) => left.has(l));
    if (!here.length) continue;
    if (scene.lines.length > 3 && here.every((l) => retakeOnly.has(l))) {
      for (const l of here) {
        if (!left.has(l)) continue;
        const k = scene.lines.indexOf(l);
        add({ id: `${scene.id}@${l}`, lines: scene.lines.slice(Math.max(0, k - 1), k + 2) });
      }
    } else add(scene);
  }
  for (const l of left) add({ id: `solo-${l}`, lines: [l] });
  return out;
}

/**
 * What can be sent now. Lines of characters that keep their Czech recording are taken out of
 * every scene. A scene that still contains a character whose voice nobody has approved yet is
 * held back whole — its lines wait until the voice is approved in the voice studio, so no
 * credits go to lines in a voice that may still change.
 */
export function generationPlan(cast: Cast, script: RoomScript, need: ReadonlySet<string>, retakeOnly: ReadonlySet<string> = new Set()):
  { plan: Array<{ scene: Scene; chars: number }>; waiting: Map<string, string[]> } {
  // Czech-kept and macOS-voiced (local) lines never go to ElevenLabs.
  const original = (l: string): boolean => { const v = cast.voices[script.lines[l]!.speaker]; return !!(v?.original || v?.local); };
  const filtered: RoomScript = {
    ...script,
    scenes: script.scenes.map((sc) => ({ ...sc, lines: sc.lines.filter((l) => !original(l)) })).filter((sc) => sc.lines.length),
  };
  const plan: Array<{ scene: Scene; chars: number }> = [];
  const waiting = new Map<string, string[]>();
  for (const p of plannedScenes(filtered, new Set([...need].filter((l) => !original(l))), retakeOnly)) {
    const unapproved = [...new Set(p.scene.lines.map((l) => script.lines[l]!.speaker))].filter((sp) => !isVoiceApproved(cast.voices[sp]));
    if (!unapproved.length) {
      plan.push(p);
      continue;
    }
    for (const sp of unapproved) waiting.set(sp, [...(waiting.get(sp) ?? []), ...p.scene.lines.filter((l) => need.has(l))]);
  }
  return { plan, waiting };
}

const sceneFiles = (room: number, scene: string): string[] => {
  const dir = join(roomCache(room), 'scenes');
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith(`${scene}.`) && f.endsWith('.json')) : [];
};

async function generateScene(room: number, cast: Cast, script: RoomScript, scene: Scene, budget: Budget): Promise<TakeMeta[]> {
  const seed = sceneSeed(room, scene.id, sceneFiles(room, scene.id).length);
  const take = takeId(cast, script, scene, seed);
  const inputs = scene.lines.map((l) => ({ text: script.lines[l]!.tagged, voice_id: cast.voices[script.lines[l]!.speaker]!.voiceId }));
  const chars = inputs.reduce((a, i) => a + i.text.length, 0);
  const r = await budget.spend(chars, () => dialogue(inputs, cast.model, cast.dialogue, seed));
  const base = join(roomCache(room), 'scenes', `${scene.id}.${take}`);
  mkdirSync(join(roomCache(room), 'scenes'), { recursive: true });
  writeFileSync(`${base}.mp3`, r.audio);
  writeJson(`${base}.json`, { scene: scene.id, take, seed, model: cast.model, settings: cast.dialogue, inputs, segments: r.segments, at: new Date().toISOString() });

  const pcm = decode(`${base}.mp3`);
  // Reported end of each input; segments carry the input index (merged by input when a voice speaks twice).
  const ends = scene.lines.map((_, k) => {
    const seg = r.segments.filter((s) => s.dialogue_input_index === k);
    return seg.length ? Math.max(...seg.map((s) => s.end_time_seconds)) : r.segments[k]?.end_time_seconds ?? 0;
  }).slice(0, -1);
  let cache: ReturnType<typeof words> | null = null;
  const cuts = boundaries(ends, quietRuns(envelopeDb(pcm), 0.01, 30),
    scene.lines.map((l) => normWord(plain(script.lines[l]!.tagged).split(' ').at(-1) ?? '')),
    () => (cache ??= whisperAvailable() ? words(`${base}.mp3`) : []));
  const at = [0, ...cuts.map((c) => c.at), seconds(pcm)];
  const now = new Date().toISOString();
  const metas: TakeMeta[] = [];
  const crowdLines: Array<{ line: string; file: string; tagged: string; description: string; crowd: NonNullable<VoiceSpec['crowd']> }> = [];
  scene.lines.forEach((line, k) => {
    const l = script.lines[line]!;
    const clip = trimSilence(slice(pcm, at[k]!, at[k + 1]!), 45, CLIP_LEAD, CLIP_TAIL);
    const file = takeAudio(room, line, take);
    encode(clip, file);
    let check: TakeMeta['check'] = null;
    // Checked before the crowd joins: the mix says the same words, but overlapping voices blur them for Whisper.
    if (whisperAvailable()) check = speechCheck(l, transcribe(file));
    if (cast.voices[l.speaker]!.crowd?.length) crowdLines.push({ line, file, tagged: l.tagged, description: cast.voices[l.speaker]!.description, crowd: cast.voices[l.speaker]!.crowd! });
    const meta: TakeMeta = {
      take, line, scene: scene.id, recipe: lineRecipe(cast, script, line), model: cast.model, speaker: l.speaker,
      voiceVersion: cast.voices[l.speaker]!.version, voiceId: cast.voices[l.speaker]!.voiceId, settings: cast.dialogue,
      seed, tagged: l.tagged, createdAt: now, cut: [round(at[k]!), round(at[k + 1]!)], dur: round(seconds(clip)), check,
    };
    saveTake(room, meta);
    metas.push(meta);
    const how = k > 0 ? ` cut:${cuts[k - 1]!.how}` : '';
    console.log(`    ${line.padEnd(22)} ${meta.dur.toFixed(2)}s${how} ${check ? (check.ok ? (check.reason ? `unchecked: "${check.asr}"` : 'ok') : `FAIL (${check.reason}): "${check.asr}"`) : 'unchecked'}`);
  });
  for (const c of crowdLines) await addCrowd(c, cast, seed, budget);
  return metas;
}

/** The crowd's voices say the line alone (same seed), then everything is mixed over the take's clip. */
async function addCrowd(c: { line: string; file: string; tagged: string; description: string; crowd: NonNullable<VoiceSpec['crowd']> }, cast: Cast, seed: number, budget: Budget): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'vo-crowd-'));
  try {
    const parts = [join(dir, 'lead.mp3')];
    copyFileSync(c.file, parts[0]!);
    for (const [k, m] of c.crowd.entries()) {
      const voiceId = m.speaker ? cast.voices[m.speaker]!.voiceId : await createVoice(`FF4E crowd ${k}`, c.description, m.generatedVoiceId!);
      try {
        const r = await budget.spend(c.tagged.length, () => dialogue([{ text: c.tagged, voice_id: voiceId }], cast.model, cast.dialogue, seed));
        const raw = join(dir, `raw${k}.mp3`);
        writeFileSync(raw, r.audio);
        const part = join(dir, `c${k}.mp3`);
        encode(trimSilence(decode(raw), 45, CLIP_LEAD, CLIP_TAIL), part);
        parts.push(part);
      } finally {
        if (!m.speaker) await deleteVoice(voiceId);
      }
    }
    crowdMix(parts, c.file, c.crowd.some((m) => !m.speaker));
    console.log(`    ${c.line.padEnd(22)} + crowd of ${c.crowd.length}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A line in a macOS `say` voice: rendered offline from the plain text (say reads it as written, so no check is needed). */
function generateLocal(room: number, cast: Cast, script: RoomScript, line: string): void {
  const l = script.lines[line]!;
  const v = cast.voices[l.speaker]!;
  const recipe = lineRecipe(cast, script, line);
  const take = createHash('sha256').update(JSON.stringify({ line, recipe, text: l.text })).digest('hex').slice(0, 10);
  const dir = mkdtempSync(join(tmpdir(), 'vo-say-'));
  try {
    const aiff = join(dir, 'a.aiff');
    execFileSync('say', ['-v', v.local!.voice, '-r', String(v.local!.rate ?? 150), '-o', aiff, l.text]);
    const clip = trimSilence(decode(aiff), 45, CLIP_LEAD, CLIP_TAIL);
    encode(clip, takeAudio(room, line, take));
    saveTake(room, {
      take, line, scene: 'local', recipe, model: `macos-say:${v.local!.voice}`, speaker: l.speaker, voiceVersion: v.version, voiceId: '',
      settings: cast.dialogue, seed: 0, tagged: l.text, createdAt: new Date().toISOString(), cut: [0, round(seconds(clip))], dur: round(seconds(clip)),
      check: { asr: l.text, ok: true, reason: `macOS voice ${v.local!.voice}: says the text as written` },
    });
    console.log(`    ${line.padEnd(22)} ${round(seconds(clip)).toFixed(2)}s macOS ${v.local!.voice}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The check of one take: its words against the line, unless the line says the English check cannot hear it. */
export function speechCheck(line: ScriptLine, asr: string): NonNullable<TakeMeta['check']> {
  if (line.unchecked) return { asr, ok: true, reason: `not checked: ${line.unchecked}` };
  const m = matchesText(plain(line.tagged), asr);
  return m.reason ? { asr, ok: m.ok, reason: m.reason } : { asr, ok: m.ok };
}

const round = (x: number): number => Math.round(x * 100) / 100;

/** Silence a cut take keeps before and after the speech. */
const CLIP_LEAD = 0.04;
const CLIP_TAIL = 0.2;

export interface GenerateOptions { lines?: ReadonlySet<string>; speaker?: string; maxAttempts: number; dryRun: boolean }

/** Generate what is missing, stale, failing or flagged in one room. Returns the lines still unresolved. */
export async function generateRoom(room: number, budget: Budget | null, opt: GenerateOptions): Promise<string[]> {
  const cast = loadCast();
  const script = loadScript(room);
  const info = roomLines(room, cast, script);
  const need = new Set(info.filter((i) => i.needs && (!opt.lines || opt.lines.has(i.line))
    && (!opt.speaker || script.lines[i.line]!.speaker === opt.speaker)).map((i) => i.line));
  // Lines that already have a usable fresh take only need selecting, not generating.
  autoSelect(room, info, opt);
  if (!need.size) return [];
  const retakeOnly = new Set(info.filter((i) => i.state === 'retake').map((i) => i.line));
  const { plan, waiting } = generationPlan(cast, script, need, retakeOnly);
  for (const [sp, ls] of waiting) console.log(`  waiting for voice approval of "${sp}" (vo voice studio): ${[...new Set(ls)].join(', ')}`);
  for (const p of plan) console.log(`  scene ${p.scene.id}: ${p.scene.lines.length} lines, ${p.chars} chars -> needed for ${p.scene.lines.filter((l) => need.has(l)).join(', ')}`);
  if (opt.dryRun || !budget) return [...need];
  for (const line of [...need]) if (cast.voices[script.lines[line]!.speaker]?.local) { generateLocal(room, cast, script, line); need.delete(line); }
  await ensureVoices(cast, [...new Set(plan.flatMap((p) => p.scene.lines.map((l) => script.lines[l]!.speaker)))]);
  for (const { scene } of plan) {
    for (let attempt = 0; attempt < opt.maxAttempts && scene.lines.some((l) => need.has(l)); attempt++) {
      console.log(`  generating scene ${scene.id} (attempt ${attempt + 1})`);
      const metas = await generateScene(room, cast, script, scene, budget);
      for (const m of metas) if (need.has(m.line) && m.check?.ok !== false) need.delete(m.line);
    }
  }
  autoSelect(room, roomLines(room, cast, script), opt);
  return [...need];
}

/** Select the newest passing fresh take for lines that have no valid selection. Retakes wait for a person. */
function autoSelect(room: number, info: readonly LineInfo[], opt: GenerateOptions): void {
  const sel = loadSelected(room);
  let changed = false;
  for (const i of info) {
    if (opt.lines && !opt.lines.has(i.line)) continue;
    if (!['missing', 'stale', 'failing'].includes(i.state)) continue;
    const t = [...i.takes].reverse().find((x) => x.recipe === i.recipe && x.check?.ok !== false);
    if (t) {
      const keep = sel[i.line]?.correction;
      sel[i.line] = { take: t.take, recipe: t.recipe, auto: true, ...(keep ? { correction: keep } : {}) };
      changed = true;
    }
  }
  if (changed) saveSelected(room, sel);
}
