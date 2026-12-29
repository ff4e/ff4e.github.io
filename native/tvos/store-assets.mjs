// The Apple TV App Store assets: screenshots and an app preview, rendered offline by the
// native host from the game itself — never screen-recorded.
//
//   node native/tvos/store-assets.mjs --out DIR                 # everything
//   node native/tvos/store-assets.mjs --out DIR --only shots    # or: preview
//   node native/tvos/store-assets.mjs --out DIR --sheet 17      # choosing moments: a contact
//                                                              # sheet of room 17, one frame a second
//
// Needs a native build (`node native/build-js.mjs`, then cmake/ninja: native/README.md) and
// ffmpeg with libx264 on PATH. DIR is the output folder; keep it outside the repository.
//
// How: the host runs headless with `--offscreen WxH` — a stand-in window of a TV's pixels that
// the game presents into with the window's own pass (the AI tier, the colour grade, the room's
// 45 px cap, the subtitles, the remote's legend, the menus inside the title-safe area) — and
// `--store-capture JOB` (native/js/storeAssets.ts) plays a room as a player would, typing its
// recorded solution move by move on a manual clock, and hands back the frames and the mixer's
// sound for that time. `--tv-mix` gives the mixer the Apple TV's trims (music -3 dB). Every run
// starts from a throwaway store with English voices and subtitles, so the output is the same every
// time. The English voices are not committed: `npm run build:voices-en` first.
//
// Screenshots: 3840×2160 PNG, opaque (RGB, no alpha). The preview: 1920×1080 at 30 fps,
// H.264 High@4.0 at 11 Mbps CBR, AAC-LC 256 kb/s 48 kHz stereo, +faststart, 25–29 s, cut from
// several rooms with short dips to black and the sound faded in and out at the ends — Apple's
// tvOS specs (App Store Connect help: screenshot and app preview specifications).
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missingEnglishVoices } from '../../tools/english-voices.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = join(repo, 'native/build/cmake/ff4e-native');
const BUNDLE = join(repo, 'native/build/game.js');
const FPS = 30;

/** Room numbers by name, for the lists below (src/data/roomTable.ts). */
const R = { PRVNI: 1, KUFRIK: 2, DRAKAR1: 13, DRAKAR: 17, VITEJTE1: 21, TETRIS: 65, WIN: 68 };

/**
 * The screenshots, in the listing's order: mostly the rooms the iPhone and iPad listings
 * show, each at a moment a fish is talking. `at` is ms after the room is playable (the
 * solution typed from its start, `gap` ms between moves); `events` are remote presses at ms.
 */
const SHOTS = [
  { file: '01-kufrik.png', room: R.KUFRIK, at: 7500, what: 'KUFRIK, Briefcase Message: "Let\'s push it down so we can take a look at it."' },
  { file: '02-drakar.png', room: R.DRAKAR, at: 3600, what: 'DRAKAR, Eight Vikings in a Boat: the sail and the crew' },
  { file: '03-vitejte1.png', room: R.VITEJTE1, at: 3000, what: 'VITEJTE1, Welcome To Our City: the Greek ruins' },
  { file: '04-tetris.png', room: R.TETRIS, at: 6000, what: 'TETRIS: the most successful game of all times' },
  { file: '05-prvni.png', room: R.PRVNI, at: 3000, what: 'PRVNI, How It All Started: the first room' },
  { file: '06-win.png', room: R.WIN, at: 6000, what: 'WIN, Favorites: the 1998 desktop, "Can you see that Notepad?"' },
  { file: '07-map.png', map: true, at: 1500, what: 'the world map, a third of the way through the game' },
  { file: '08-top-bar.png', room: R.DRAKAR1, at: 2400, events: [[1500, '+RemoteBack'], [1520, '-RemoteBack']], what: 'DRAKAR1, The Last Voyage, with the top bar open (Back)' },
];

/** The rooms a third of the way in: what the map shot shows as solved. */
const MAP_SOLVED = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];

/**
 * The app preview's cuts, in order: `from` ms after the room is playable, for `secs`. The
 * 5 s poster frame falls in the first. Each cut starts and ends between two lines of the
 * English voice-over, so no sentence is broken off.
 */
const CLIPS = [
  { room: R.PRVNI, from: 0, secs: 5.6, what: 'PRVNI: the pipe falls in, "What was that?" "I have no idea."' },
  { room: R.KUFRIK, from: 4450, secs: 6.7, what: 'KUFRIK: "Well, there\'s nothing we can do about it. Let\'s push it down so we can take a look at it."' },
  { room: R.TETRIS, from: 2750, secs: 9.4, what: 'TETRIS: "So this is what the most successful game of all time looked like." "Only deep respect for its memory…"' },
  { room: R.DRAKAR, from: 1500, secs: 7.2, what: 'DRAKAR: "This ship must have sunk a long time ago." "Definitely. It\'s one of the earliest drakkars."' },
];
/** A dip to black at each cut, and the sound's fades at the ends, s. */
const DIP = 0.2;
const AUDIO_IN = 0.5;
const AUDIO_OUT = 0.6; // short: the last line runs almost to the end
/** A player's pace between moves, ms: the solution typed as fast as the game takes it is a blur. */
const GAP = 220;

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const out = opt('--out') && resolve(opt('--out'));
if (!out) {
  console.error('usage: node native/tvos/store-assets.mjs --out DIR [--only shots|preview] [--sheet ROOM]');
  process.exit(2);
}
for (const [path, how] of [[HOST, 'build the native host (native/README.md)'], [BUNDLE, 'node native/build-js.mjs']]) {
  if (!existsSync(path)) {
    console.error(`missing ${path}: ${how}`);
    process.exit(1);
  }
}
// Without them the game speaks Czech, and says nothing about it.
const voices = missingEnglishVoices(repo);
if (voices.missing.length) {
  console.error(`missing ${voices.missing.length} English voice files (public/data/Sound/en): npm run build:voices-en`);
  process.exit(1);
}
let encoders = '';
try {
  encoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { stdio: 'pipe' }).toString();
} catch {
  console.error('store-assets: ffmpeg is not on PATH');
  process.exit(1);
}
if (!encoders.includes('libx264')) {
  console.error('store-assets: ffmpeg has no libx264');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
// Everything below fails by throwing, never by exiting, so the `finally` at the end always
// removes this folder: a preview's lossless cuts are well over a gigabyte.
const tmp = mkdtempSync(join(tmpdir(), 'ff4e-store-'));
const cleanUp = () => rmSync(tmp, { recursive: true, force: true });
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cleanUp();
    process.exit(130);
  });
}

class Failure extends Error {}
function fail(why) {
  throw new Failure(why);
}

/** A fresh store for one run: English needs nothing stored; the map shot gets its progress. */
function freshStore(name, solved = []) {
  const path = join(tmp, `${name}.json`);
  writeFileSync(path, JSON.stringify(solved.length ? { 'ff.solved': JSON.stringify(solved) } : {}));
  return path;
}

/** Run one capture job; `pipe`, when given, takes the frames on fd 3. Resolves when the host exits 0. */
function capture(size, job, store, pipe) {
  const argv = [BUNDLE, '--root', join(repo, 'public'), '--offscreen', size, '--tv-mix', '--store', store,
    '--store-capture', JSON.stringify(job)];
  const host = spawn(HOST, argv, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe', pipe ? 'pipe' : 'ignore'] });
  let log = '';
  host.stdout.on('data', (d) => (log += d));
  host.stderr.on('data', (d) => (log += d));
  if (pipe) {
    host.stdio[3].pipe(pipe);
    // An encoder that dies stops draining the frames, and the host would block on its next
    // write for ever: stop it, and let its exit report the failure.
    // (A pipe closed after the host's frames all went through has finished, and is no break.)
    const broken = () => !pipe.writableFinished && host.exitCode === null && host.kill();
    pipe.on('error', broken);
    pipe.on('close', broken);
  }
  return new Promise((ok, no) => {
    host.on('error', (e) => no(new Failure(`cannot run ${HOST}: ${e.message}`)));
    host.on('close', (code, signal) => {
      const said = log.split('\n').find((l) => l.startsWith('store capture'));
      if (code === 0 && said) {
        console.log(`  ${said.replace('store capture: ', '')}`);
        ok();
      } else no(new Failure(`host exited ${signal ? `on ${signal} (its frames' pipe broke: the encoder failed?)` : code}:\n${log.split('\n').slice(-15).join('\n')}`));
    });
  });
}

/** Apple's AAC encoder (AudioToolbox) at a constant 256 kb/s where ffmpeg has it, else ffmpeg's own. */
function aacEncoder() {
  return /\baac_at\b/.test(encoders) ? ['-c:a', 'aac_at', '-aac_at_mode', 'cbr'] : ['-c:a', 'aac'];
}

function ffmpeg(argv) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...argv], { stdio: 'inherit' });
  if (r.status !== 0) fail(`ffmpeg failed: ffmpeg ${argv.join(' ')}`);
}

const msJob = (o) => ({ screen: o.map ? 'map' : 'room', room: o.room, fps: FPS, gap: GAP, events: o.events, seed: 1 });

async function shots() {
  for (const s of SHOTS) {
    console.log(`${s.file}: ${s.what}`);
    // Each shot twice, from a fresh store each time: the two must be the same bytes, or
    // something in the capture follows the wall clock and a rerun would not reproduce it.
    const [raw, again] = [join(tmp, 'shot.rgba'), join(tmp, 'shot-again.rgba')];
    for (const f of [raw, again]) {
      rmSync(f, { force: true });
      await capture('3840x2160@2', { ...msJob(s), start: s.at, frames: 1, framesOut: f }, freshStore('shot', s.map ? MAP_SOLVED : []));
    }
    if (!readFileSync(raw).equals(readFileSync(again))) fail(`${s.file}: two runs of the same shot differ`);
    // RGB, not RGBA: the App Store takes no alpha channel.
    ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '3840x2160', '-i', raw, '-pix_fmt', 'rgb24', '-frames:v', '1', '-update', '1', join(out, s.file)]);
  }
}

/** One cut: its frames, losslessly, and its sound (f32 mono at the mixer's 22050 Hz). */
async function clip(c, i) {
  const video = join(tmp, `clip${i}.mkv`);
  const sound = join(tmp, `clip${i}.f32`);
  const frames = Math.round(c.secs * FPS);
  const enc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1920x1080',
    '-r', String(FPS), '-i', 'pipe:0', '-c:v', 'ffv1', '-pix_fmt', 'bgr0', video], { stdio: ['pipe', 'inherit', 'inherit'] });
  const encoded = new Promise((ok, no) => {
    enc.on('error', no);
    enc.on('close', (code) => (code === 0 ? ok() : no(new Failure(`ffmpeg (cut ${i + 1}) exited ${code}`))));
  });
  encoded.catch(() => {}); // awaited below; handled now so a failed capture first leaves no unhandled rejection
  enc.stdin.on('error', () => {}); // an encoder that died: its exit is the error reported
  try {
    await capture('1920x1080', { ...msJob(c), start: c.from, frames, framesOut: '/dev/fd/3', audioOut: sound }, freshStore(`clip${i}`), enc.stdin);
  } catch (e) {
    enc.kill();
    throw e;
  }
  await encoded;
  return { video, sound, secs: frames / FPS };
}

async function preview() {
  const parts = [];
  for (const [i, c] of CLIPS.entries()) {
    console.log(`cut ${i + 1}: ${c.what}`);
    parts.push(await clip(c, i));
  }
  const total = parts.reduce((a, p) => a + p.secs, 0);
  const inputs = parts.flatMap((p) => ['-i', p.video, '-f', 'f32le', '-ar', '22050', '-ac', '1', '-i', p.sound]);
  const n = parts.length;
  const f = [];
  for (const [i, p] of parts.entries()) {
    const fadeIn = i === 0 ? 0.25 : DIP;
    const fadeOut = i === n - 1 ? 0.5 : DIP;
    f.push(`[${2 * i}:v]fade=t=in:st=0:d=${fadeIn},fade=t=out:st=${(p.secs - fadeOut).toFixed(3)}:d=${fadeOut}[v${i}]`);
    // A short fade at every cut, so no cut clicks; the sound is the cut's own, sample for sample.
    f.push(`[${2 * i + 1}:a]atrim=0:${p.secs.toFixed(4)},apad=whole_dur=${p.secs.toFixed(4)},` +
      `afade=t=in:st=0:d=${i === 0 ? AUDIO_IN : 0.06},afade=t=out:st=${(p.secs - (i === n - 1 ? AUDIO_OUT : 0.08)).toFixed(3)}:d=${i === n - 1 ? AUDIO_OUT : 0.08}[a${i}]`);
  }
  f.push(`${parts.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${n}:v=1:a=1[cv][ca]`);
  f.push('[cv]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[vout]');
  f.push('[ca]aresample=48000:filter_size=64,pan=stereo|c0=c0|c1=c0,alimiter=limit=0.97:level=false,asetnsamples=n=1024:p=0[aout]');
  const file = join(out, 'app-preview-1920x1080.mp4');
  ffmpeg([...inputs, '-filter_complex', f.join(';'), '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.0', '-preset', 'slow', '-r', String(FPS), '-g', String(FPS),
    '-b:v', '11M', '-minrate', '11M', '-maxrate', '11M', '-bufsize', '11M', '-x264-params', 'nal-hrd=cbr:force-cfr=1',
    // One thread: threaded x264's rate control varies run to run (frame 7 on), one thread does not.
    '-threads:v', '1',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    ...aacEncoder(), '-b:a', '256k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', file]);
  console.log(`${file}: ${total.toFixed(2)} s, ${(statSync(file).size / 1e6).toFixed(1)} MB`);
  // The default poster frame, to look at.
  ffmpeg(['-ss', '5', '-i', file, '-frames:v', '1', '-update', '1', join(out, 'app-preview-poster-5s.png')]);
}

/** A contact sheet of one room: a frame a second from its start, typed at the preview's pace. */
async function sheet(room, secs = 36) {
  const raw = join(tmp, 'sheet.rgba');
  await capture('1920x1080', { ...msJob({ room }), start: 0, frames: secs * FPS, every: FPS, framesOut: raw }, freshStore('sheet'));
  const file = join(out, `sheet-room${room}.jpg`);
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1920x1080', '-i', raw, '-vf', `scale=640:-1,pad=644:364:2:2:white,tile=4x${Math.ceil(secs / 4)}`,
    '-frames:v', '1', '-update', '1', file]);
  console.log(`${file}: second 0 top left, one a second, row by row`);
}

try {
  if (opt('--sheet')) await sheet(Number(opt('--sheet')));
  else {
    if (opt('--only') !== 'preview') await shots();
    if (opt('--only') !== 'shots') await preview();
  }
} catch (e) {
  console.error(`store-assets: ${e instanceof Failure ? e.message : e.stack ?? e}`);
  process.exitCode = 1;
} finally {
  cleanUp();
}
