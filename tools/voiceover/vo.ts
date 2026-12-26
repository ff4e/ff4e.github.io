/**
 * English voice-over pipeline — see tools/voiceover/README.md for the workflow.
 *
 *   npm run vo -- status [room…]                     what is missing / stale / failing, and what it would cost
 *   npm run vo -- generate [room…] [--line id,…] [--speaker s] [--max-credits n] [--dry-run]
 *   npm run vo -- retake <line> [--note "…"] [--now]  ask for a new take of a line (a bug fix)
 *   npm run vo -- select <line> <take>
 *   npm run vo -- studio [--port n] [--per-action n] [--account-cap n]   approve lines one by one, ask for corrections
 *   npm run vo -- corrections [room…]                notes left in the studio, for the next tag edit
 *   npm run vo -- build [room…]                       reverb + in-game preview of the selected takes
 *   npm run vo -- pack [room…]                        English room packages for the game's Voices option (public/data/Sound/en, not committed)
 *   npm run vo -- export [room…]                      archive the selected raw takes (out/voiceover/)
 *   npm run vo -- keep [room…]                        copy the selected take of every line into takes/ (committed; studio and pack do it too)
 *   npm run vo -- voice list | ensure [speaker…] | drop <speaker> | approve <speaker…>
 *   npm run vo -- voice original <speaker> --reason "…"   keep the character's Czech recording (no --reason: undo)
 *   npm run vo -- voice local <speaker> [<macOS voice>] [--rate n]   speak with a macOS `say` voice, offline and free (no voice: undo)
 *   npm run vo -- voice design <speaker> --description "…" --text "…" [--seed n]
 *   npm run vo -- voice pick <speaker> <run> <n> [--replace]
 *   npm run vo -- init <room>                         script skeleton from the room's FFT and the reviewed English
 *   npm run vo -- english [room…] [--dry-run]         bring scripts up to the reviewed English (tools/subtitle-review/english.json)
 *   npm run vo -- subtitles                           the game's reviewed English subtitle table (src/data/reviewedEnglishText.ts) from english.json
 *   npm run vo -- measure <room>                      Czech delivery measurements, for writing tags
 */
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { vectorSubtitleText } from '../../src/render/subtitleChars.js';
import { roomByNumber } from '../../src/data/roomTable.js';
import { buildRoom, exportSelected, ingamePreview } from './lib/build.js';
import { addSpeakerZ, fftEntries, measureLine } from './lib/czech.js';
import { ENGLISH_PATH, REVIEWED_TABLE_PATH, retag, reviewedEnglish, reviewedTableSource } from './lib/english.js';
import { accountVoices, Budget, creditRate, subscription } from './lib/eleven.js';
import { generateRoom, generationPlan, roomLines } from './lib/generate.js';
import { isApproved, isVoiceApproved } from './lib/recipe.js';
import { keepSelected, loadCast, loadScript, loadSelected, saveCast, saveScript, saveSelected, scriptedRooms, scriptPath } from './lib/store.js';
import { studio } from './lib/studio.js';
import { packRoom } from './lib/pack.js';
import { PACKAGES, type RoomScript } from './lib/types.js';
import { designVoice, dropVoice, ensureVoices, pickVoice } from './lib/voices.js';
import { whisperAvailable } from './lib/whisper.js';

// ffmpeg and whisper-cli usually live in Homebrew's bin, which a shell started without a login
// profile (after a reboot, from an app) may not have on PATH — and then every audio step fails.
for (const dir of ['/opt/homebrew/bin', '/usr/local/bin']) {
  if (existsSync(dir) && !(process.env.PATH ?? '').split(':').includes(dir)) process.env.PATH = `${process.env.PATH ?? ''}:${dir}`;
}
if (spawnSync('ffmpeg', ['-version']).status !== 0) {
  console.error('ffmpeg not found on PATH — install it (brew install ffmpeg); every audio step needs it.');
  process.exit(1);
}

const argv = process.argv.slice(2);
const flags = new Map<string, string>();
const pos: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (a.startsWith('--')) {
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { flags.set(a.slice(2), next); i++; } else flags.set(a.slice(2), 'true');
  } else pos.push(a);
}
const [cmd, ...rest] = pos;
const rooms = (xs: string[]): number[] => (xs.length ? xs.map(Number) : scriptedRooms());

function roomOfLine(line: string): number {
  const r = scriptedRooms().find((room) => line in loadScript(room).lines);
  if (r === undefined) throw new Error(`no script has line ${line}`);
  return r;
}

async function status(rs: number[]): Promise<void> {
  let total = 0;
  const cast = loadCast();
  const waitingAll = new Map<string, number>();
  for (const room of rs) {
    const script = loadScript(room);
    const info = roomLines(room, cast, script);
    const need = new Set(info.filter((i) => i.needs).map((i) => i.line));
    const retakeOnly = new Set(info.filter((i) => i.state === 'retake').map((i) => i.line));
    const { plan, waiting } = generationPlan(cast, script, need, retakeOnly);
    const chars = plan.reduce((a, p) => a + p.chars, 0);
    total += chars;
    const counts = new Map<string, number>();
    for (const i of info) counts.set(i.state, (counts.get(i.state) ?? 0) + 1);
    const sel = loadSelected(room);
    const voiced = info.filter((i) => i.state !== 'original');
    const approved = voiced.filter((i) => isApproved(sel[i.line], i.recipe)).length;
    console.log(`${String(room).padStart(3, '0')} ${script.name}: ${[...counts].map(([k, v]) => `${v} ${k}`).join(', ')}; ${approved}/${voiced.length} approved` +
      (chars ? ` — generate ~${Math.ceil(chars * creditRate())} credits` : ''));
    for (const [sp, ls] of waiting) waitingAll.set(sp, (waitingAll.get(sp) ?? 0) + new Set(ls).size);
    for (const i of info.filter((x) => x.state !== 'ok' && x.state !== 'original')) {
      const why = sel[i.line]?.retake?.note;
      const sp = script.lines[i.line]!.speaker;
      const wait = waiting.has(sp) ? ` (waiting for "${sp}" voice approval)` : '';
      console.log(`    ${i.line.padEnd(24)} ${i.state}${why ? ` — "${why}"` : ''}${i.needs ? wait : ' (a take is ready: choose it in vo studio)'}`);
    }
  }
  const unapproved = Object.entries(cast.voices).filter(([, v]) => !v.original && !isVoiceApproved(v)).map(([k]) => k);
  if (unapproved.length) console.log(`voices not approved yet (vo studio → Voices): ${unapproved.join(', ')}`);
  for (const [sp, n] of waitingAll) console.log(`  ${n} line(s) wait for "${sp}"`);
  if (rs.length > 1) console.log(`total to generate now: ~${Math.ceil(total * creditRate())} credits`);
}

async function generate(rs: number[]): Promise<void> {
  const dry = flags.has('dry-run');
  if (!whisperAvailable()) console.log('warning: whisper.cpp not found — takes will not be checked (brew install whisper-cpp; see README)');
  const budget = dry ? null : new Budget(argv.join(' '), Number(flags.get('max-credits') ?? 1500));
  await budget?.open();
  const lines = flags.get('line') ? new Set(flags.get('line')!.split(',')) : undefined;
  const left: string[] = [];
  try {
    for (const room of rs) {
      console.log(`room ${room}`);
      left.push(...await generateRoom(room, budget, {
        ...(lines ? { lines } : {}), ...(flags.get('speaker') ? { speaker: flags.get('speaker')! } : {}),
        maxAttempts: Number(flags.get('attempts') ?? 3), dryRun: dry,
      }));
    }
  } finally {
    const spent = await budget?.close();
    if (spent !== undefined) console.log(`credits used: ${spent}`);
  }
  if (left.length) console.log(`${dry ? 'would generate' : 'still unresolved'}: ${left.join(', ')}`);
}

function init(room: number): void {
  if (existsSync(scriptPath(room))) throw new Error(`${scriptPath(room)} exists — edit it instead`);
  const name = PACKAGES[room] ?? roomByNumber(room)?.jmeno;
  if (!name) throw new Error(`no room ${room}`);
  const script: RoomScript = { room, name, lines: {}, scenes: [] };
  for (const e of fftEntries(room)) {
    const text = reviewedEnglish(room, e.name) ?? vectorSubtitleText(e.en.text).replace(/\u2019/g, "'").replace(/\u2026/g, '...').trim();
    if (!text) continue; // grunts, songs, effects: the Czech sound stays
    // "<prefix>-<m|v|x…>-<name>"; names outside that pattern (KD-uvod, help1) get a placeholder from their prefix.
    const parts = e.name.split('-');
    const who = parts.length >= 3 && parts[1]!.length === 1 ? parts[1]! : `@${parts[0]!.replace(/\d+$/, '')}`;
    script.lines[e.name] = {
      speaker: who === 'm' ? 'small' : who === 'v' ? 'big' : `${String(room).padStart(3, '0')}-${who.replace('@', '')}`,
      cz: vectorSubtitleText(e.cz.text).trim(), text, tagged: text, czSec: Math.round((e.delka / 22050) * 100) / 100,
    };
    script.scenes.push({ id: e.name, lines: [e.name] });
  }
  saveScript(script);
  console.log(`wrote ${scriptPath(room)}: ${Object.keys(script.lines).length} lines, one scene each.
Next: group the lines into scenes in play order (with delays from src/rooms/*.ts), write the tags, add any new speaker to cast.json.`);
}

/**
 * Bring scripted rooms up to the reviewed English. A line whose tags only lead the text gets the
 * new words under the same tags; a line with tags inside it, CAPS emphasis or a spelled-out
 * workaround is listed for a hand edit and left alone. Either way the changed lines go stale, so
 * `generate` re-records them and the studio asks for approval again.
 */
function english(list: number[], dry: boolean): void {
  if (!existsSync(ENGLISH_PATH)) throw new Error(`${ENGLISH_PATH} is missing`);
  let changed = 0;
  const byHand: string[] = [];
  for (const room of list) {
    const script = loadScript(room);
    let n = 0;
    for (const [id, l] of Object.entries(script.lines)) {
      const en = reviewedEnglish(room, id);
      if (en === undefined || en === l.text || l.ownText) continue;
      const tagged = retag(l.tagged, l.text, en);
      if (!tagged) { byHand.push(`${id} (room ${room})\n    now: ${l.tagged}\n    new: ${en}`); continue; }
      l.text = en;
      l.tagged = tagged;
      n++;
    }
    if (n && !dry) saveScript(script);
    if (n) console.log(`room ${room}: ${n} lines ${dry ? 'would change' : 'changed'}`);
    changed += n;
  }
  console.log(`${changed} lines ${dry ? 'would change' : 'changed'}${byHand.length ? `; ${byHand.length} need a hand edit (tags inside the line):` : '.'}`);
  for (const b of byHand) console.log(`  ${b}`);
}

function measure(room: number): void {
  const script = loadScript(room);
  const rows = Object.entries(script.lines).filter(([, l]) => !l.added).map(([line, l]) => ({ ...measureLine(room, line, l.cz), speaker: l.speaker }));
  addSpeakerZ(rows);
  for (const r of rows) {
    console.log(`${r.line.padEnd(24)} ${String(r.sec).padStart(5)}s f0 ${String(r.f0).padStart(4)} Hz (z ${r.z?.f0 ?? '-'}) range ${r.rangeSt} st (z ${r.z?.range ?? '-'})`
      + ` loud z ${r.z?.db ?? '-'} rate ${r.sylPerSec} syl/s (z ${r.z?.rate ?? '-'}) pauses ${JSON.stringify(r.pauses)}`);
  }
}

async function voice(sub: string | undefined, args: string[]): Promise<void> {
  if (sub === 'list') {
    const cast = loadCast();
    const acc = await accountVoices();
    const sub_ = await subscription();
    console.log(`account: ${acc.length}/${sub_.voice_limit} custom voices`);
    for (const v of acc) {
      const who = Object.entries(cast.voices).find(([, c]) => c.voiceId === v.voice_id)?.[0];
      console.log(`  ${v.name.padEnd(34)} ${who ? `= cast "${who}"` : '(not in cast.json)'}`);
    }
    for (const [sp, c] of Object.entries(cast.voices)) if (!acc.some((v) => v.voice_id === c.voiceId)) console.log(`  cast "${sp}" v${c.version}: not on the account (vo voice ensure ${sp})`);
  } else if (sub === 'ensure') {
    const cast = loadCast();
    await ensureVoices(cast, args.length ? args : Object.keys(cast.voices));
  } else if (sub === 'approve') {
    const cast = loadCast();
    if (!args.length) throw new Error('vo voice approve <speaker…>');
    const missing = args.filter((a) => !cast.voices[a]);
    if (missing.length) throw new Error(`no voice ${missing.map((m) => `"${m}"`).join(', ')}`);
    const at = new Date().toISOString();
    for (const a of args) {
      const v = cast.voices[a]!;
      v.approved = { version: v.version, at };
      console.log(`"${a}" v${v.version} approved; its lines can be generated.`);
    }
    saveCast(cast);
  } else if (sub === 'local') {
    const cast = loadCast();
    const v = cast.voices[args[0]!];
    if (!v) throw new Error(`no voice "${args[0]}"`);
    if (args[1]) v.local = { voice: args[1], ...(flags.has('rate') ? { rate: Number(flags.get('rate')) } : {}) };
    else delete v.local;
    saveCast(cast);
    console.log(args[1] ? `"${args[0]}" speaks with the macOS voice ${args[1]}; vo generate renders its lines locally.` : `"${args[0]}" is voiced by ElevenLabs again.`);
  } else if (sub === 'original') {
    const cast = loadCast();
    const v = cast.voices[args[0]!];
    if (!v) throw new Error(`no voice "${args[0]}"`);
    const reason = flags.get('reason');
    if (reason) v.original = reason;
    else delete v.original;
    saveCast(cast);
    console.log(reason ? `"${args[0]}" keeps its Czech recording.` : `"${args[0]}" is voiced in English again.`);
  } else if (sub === 'drop') {
    await dropVoice(args[0]!);
  } else if (sub === 'design') {
    const b = new Budget(`voice design ${args[0]}`, Number(flags.get('max-credits') ?? 500));
    await b.open();
    const seed = Number(flags.get('seed') ?? Math.floor(Math.random() * 1_000_000));
    await designVoice(args[0]!, flags.get('description') ?? '', flags.get('text') ?? '', seed, b);
    await b.close();
    console.log('Listen to the three preview files above, then: vo voice pick <speaker> <run> <n> [--replace]');
  } else if (sub === 'pick') {
    const v = await pickVoice(args[0]!, args[1]!, Number(args[2]), flags.has('replace'));
    console.log(`"${args[0]}" is now version ${v.version}. vo status shows the lines to re-record.`);
  } else throw new Error('vo voice list|ensure|drop|design|pick');
}

async function main(): Promise<void> {
  switch (cmd) {
    case 'status': return status(rooms(rest));
    case 'generate': return generate(rooms(rest));
    case 'retake': {
      const line = rest[0]!;
      const room = roomOfLine(line);
      const sel = loadSelected(room);
      sel[line] = { ...(sel[line] ?? { take: '', recipe: '' }), retake: { note: flags.get('note') ?? '', at: new Date().toISOString() } };
      saveSelected(room, sel);
      console.log(`retake requested for ${line}`);
      if (flags.has('now')) { flags.set('line', line); return generate([room]); }
      return;
    }
    case 'select': {
      const [line, take] = rest;
      const room = roomOfLine(line!);
      const t = roomLines(room).find((i) => i.line === line)?.takes.find((x) => x.take === take);
      if (!t) throw new Error(`no take ${take} for ${line}`);
      const sel = loadSelected(room);
      sel[line!] = { take: t.take, recipe: t.recipe };
      return saveSelected(room, sel);
    }
    case 'studio': return studio(Number(flags.get('port') ?? 8125), Number(flags.get('per-action') ?? 200), Number(flags.get('account-cap') ?? 8000));
    case 'corrections':
      for (const room of rooms(rest)) {
        const script = loadScript(room);
        for (const [line, s] of Object.entries(loadSelected(room))) {
          if (s.correction) console.log(`${line}\n  note:   ${s.correction.note}\n  tagged: ${script.lines[line]?.tagged}\n  czech:  ${script.lines[line]?.cz}\n  why:    ${script.lines[line]?.note ?? ''}`);
        }
      }
      return;
    case 'build':
      for (const room of rooms(rest)) {
        const r = buildRoom(room);
        console.log(`room ${room}: built ${r.built} lines${r.skipped.length ? `, skipped ${r.skipped.join(', ')}` : ''}`);
        for (const lang of ['en', 'cz'] as const) { const f = ingamePreview(room, lang); if (f) console.log(`  ${f}`); }
      }
      return;
    case 'pack':
      for (const room of rooms(rest)) {
        const r = packRoom(room);
        console.log(`room ${room}: ${r.english} English lines (${r.subtitles} subtitles reworded), ${r.czech} Czech sounds kept -> ${r.file}`);
      }
      console.log('Play them with Options > Voices > English (npm run dev).');
      return;
    case 'export': console.log(exportSelected(rooms(rest))); return;
    case 'keep':
      for (const room of rooms(rest)) keepSelected(room);
      console.log('takes/ holds the selected take of every line (commit it with selected/).');
      return;
    case 'voice': return voice(rest[0], rest.slice(1));
    case 'init': return init(Number(rest[0]));
    case 'english': return english(rooms(rest), flags.has('dry-run'));
    case 'subtitles':
      writeFileSync(REVIEWED_TABLE_PATH, reviewedTableSource());
      console.log(`wrote ${REVIEWED_TABLE_PATH} (the reviewed English subtitles every player sees)`);
      return;
    case 'measure': return measure(Number(rest[0]));
    default: console.log('usage: see the header of tools/voiceover/vo.ts or tools/voiceover/README.md');
  }
}

// Piping into `head` closes stdout early; that is not an error.
process.stdout.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(0); });

main().catch((e: unknown) => { console.error((e as Error).message ?? e); process.exit(1); });
