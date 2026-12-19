/**
 * Character voices: design, pick, and keep them on the account.
 *
 * The account holds few voice slots (3 on pay-as-you-go, 30 on Creator), so a voice may be
 * deleted to make room and recreated later: the chosen design preview (`generatedVoiceId`)
 * recreates the same voice, which is why recreating does NOT bump the version — the lines
 * made with it stay valid. Picking a different design DOES bump it, and every line of that
 * character turns stale.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode, pitchStats } from './audio.js';
import { accountVoices, createVoice, deleteVoice, design, type Budget } from './eleven.js';
import { loadCast, readJson, saveCast, writeJson } from './store.js';
import { CACHE_DIR, type Cast, type VoiceSpec } from './types.js';

const DESIGN_MODEL = 'eleven_ttv_v3';

/** Make sure every listed speaker's voice exists on the account; recreate missing ones from their design. */
export async function ensureVoices(cast: Cast, speakers: readonly string[]): Promise<void> {
  const have = new Set((await accountVoices()).map((v) => v.voice_id));
  let changed = false;
  for (const sp of speakers) {
    const v = cast.voices[sp];
    if (!v) throw new Error(`speaker "${sp}" has no voice in cast.json — run: vo voice design ${sp} ...`);
    if (have.has(v.voiceId)) continue;
    console.log(`  voice "${sp}" is not on the account — recreating it from its design preview`);
    try {
      v.voiceId = await createVoice(v.name, v.description, v.generatedVoiceId);
    } catch (e) {
      throw new Error(`could not recreate "${sp}": ${(e as Error).message}\n` +
        '  If the account is out of voice slots, free one (vo voice list / vo voice drop <speaker>).\n' +
        '  If the design preview has expired, design it again with the stored description and seed (vo voice design).');
    }
    changed = true;
  }
  if (changed) saveCast(cast);
}

const designDir = (speaker: string, run: string): string => join(CACHE_DIR, 'voices', speaker, run);

/** Three previews for a character. Saved with their pitch so a lower/higher voice can be found without listening to all. */
export async function designVoice(speaker: string, description: string, text: string, seed: number, budget: Budget): Promise<string> {
  if (text.length < 100 || text.length > 1000) throw new Error('design text must be 100-1000 characters');
  const run = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}-s${seed}`;
  const previews = await budget.spend(text.length, () => design(description, text, DESIGN_MODEL, seed));
  const dir = designDir(speaker, run);
  mkdirSync(dir, { recursive: true });
  const out = previews.map((p, k) => {
    const file = join(dir, `${k}.mp3`);
    writeFileSync(file, Buffer.from(p.audio_base_64, 'base64'));
    const st = pitchStats(decode(file, 22050), 50, 600);
    return { k, generatedVoiceId: p.generated_voice_id, file, f0: st?.median ?? null, rangeSt: st?.rangeSt ?? null };
  });
  writeJson(join(dir, 'design.json'), { speaker, description, text, seed, model: DESIGN_MODEL, previews: out });
  for (const p of out) console.log(`  ${run}/${p.k}: median ${p.f0} Hz, range ${p.rangeSt} st  ${p.file}`);
  return run;
}

/** Make preview `n` of design run `run` the character's voice. */
export async function pickVoice(speaker: string, run: string, n: number, replace: boolean): Promise<VoiceSpec> {
  const d = readJson<{ description: string; text: string; seed: number; model: string; previews: Array<{ generatedVoiceId: string }> }>(
    join(designDir(speaker, run), 'design.json'));
  const p = d.previews[n];
  if (!p) throw new Error(`no preview ${n} in ${run}`);
  const cast = loadCast();
  const old = cast.voices[speaker];
  if (old && replace && (await accountVoices()).some((v) => v.voice_id === old.voiceId)) await deleteVoice(old.voiceId);
  const name = old?.name ?? `FF4E ${speaker}`;
  const voiceId = await createVoice(name, d.description, p.generatedVoiceId);
  const { history: oldHistory, ...oldSpec } = old ?? ({} as VoiceSpec);
  const spec: VoiceSpec = {
    version: (old?.version ?? 0) + 1, name, description: d.description, designText: d.text, designModel: d.model,
    designSeed: d.seed, generatedVoiceId: p.generatedVoiceId, voiceId,
    ...(old?.post ? { post: old.post } : {}),
    history: [...(oldHistory ?? []), ...(old ? [{ ...oldSpec, retired: new Date().toISOString() }] : [])],
  };
  cast.voices[speaker] = spec;
  saveCast(cast);
  return spec;
}

/** Free a slot: delete the account voice; cast.json keeps everything needed to recreate it. */
export async function dropVoice(speaker: string): Promise<void> {
  const v = loadCast().voices[speaker];
  if (!v) throw new Error(`no voice "${speaker}" in cast.json`);
  await deleteVoice(v.voiceId);
}
