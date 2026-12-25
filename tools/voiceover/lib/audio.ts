/** Audio helpers: ffmpeg in and out, loudness envelopes, simple pitch. Mono float PCM throughout. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export interface Pcm { data: Float32Array; rate: number }

export function decode(path: string, rate = 44100): Pcm {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'],
    { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
  return { data: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4).slice(), rate };
}

/** 16-bit PCM WAV bytes. */
function wavBytes(pcm: Pcm): Buffer {
  const n = pcm.data.length;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(pcm.rate, 24); b.writeUInt32LE(pcm.rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.data[i]! * 32767))), 44 + i * 2);
  return b;
}

/**
 * Write PCM as wav, or as mp3 (128 kbps) through a temporary wav — piping PCM into ffmpeg's
 * stdin from spawnSync stalled on some lines, a file never does.
 */
export function encode(pcm: Pcm, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  if (path.endsWith('.wav')) {
    writeFileSync(path, wavBytes(pcm));
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'vo-enc-'));
  try {
    const wav = join(dir, 'a.wav');
    writeFileSync(wav, wavBytes(pcm));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', path], { stdio: ['ignore', 'ignore', 'pipe'] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const seconds = (pcm: Pcm): number => pcm.data.length / pcm.rate;

/** Pitch (and formants) shifted by `semitones`, speed kept: asetrate changes both, atempo gives the speed back. */
export function pitchShift(pcm: Pcm, semitones: number): Pcm {
  const f = 2 ** (semitones / 12);
  // Through temporary files: piping the samples in and out of ffmpeg stalled a whole pack once.
  const dir = mkdtempSync(join(tmpdir(), 'vo-pitch-'));
  try {
    const src = join(dir, 'in.wav'), out = join(dir, 'out.wav');
    writeFileSync(src, wavBytes(pcm));
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', src, '-af', `asetrate=${Math.round(pcm.rate * f)},aresample=${pcm.rate},atempo=${1 / f}`, out],
      { stdio: ['ignore', 'ignore', 'pipe'] });
    return decode(out, pcm.rate);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Active speech level, dB: the mean power of the 50 ms frames within 30 dB of the loudest one. */
export function speechLevel(data: ArrayLike<number>, rate: number): number {
  const fr = Math.round(0.05 * rate), db: number[] = [];
  for (let i = 0; i + fr <= data.length; i += fr) {
    let s = 0;
    for (let j = i; j < i + fr; j++) s += data[j]! ** 2;
    db.push(10 * Math.log10(s / fr + 1e-12));
  }
  if (!db.length) return -100;
  const mx = Math.max(...db), act = db.filter((d) => d > mx - 30);
  return 10 * Math.log10(act.reduce((a, d) => a + 10 ** (d / 10), 0) / act.length);
}

/**
 * A small crowd from several voices saying the same line: `files[0]` (the character's own voice)
 * leads, the others follow 18 and 35 ms later, and two pitch-shifted copies (+2 and -1 semitone,
 * tempo kept) thicken it. Offsets were tightened until Whisper still heard the words of the room 51
 * escargot line: at up to 120 ms it heard "need extra books" for "mean escargots".
 * Writes `out` (mp3); the files must be in the same order every time for a take to be repeatable.
 */
export function crowdMix(files: readonly string[], out: string, copies = true): void {
  if (files.length < 2) throw new Error('crowdMix needs at least two voices');
  const voices = files.map((_, k) => `[${k}]aresample=44100,adelay=${[0, 18, 35, 50][k] ?? 50 + 15 * k},volume=${[1, 0.85, 0.8, 0.75][k] ?? 0.7}[v${k}]`);
  const n = files.length;
  // asetrate raises pitch and speed together; atempo gives the speed back.
  const extra = !copies ? [] : [`[${n}]aresample=44100,asetrate=44100*1.12,aresample=44100,atempo=0.95,adelay=10,volume=0.5[p0]`,
    `[${n + 1}]aresample=44100,asetrate=44100*0.95,aresample=44100,atempo=1.02,adelay=28,volume=0.5[p1]`];
  const graph = [...voices, ...extra, `${files.map((_, k) => `[v${k}]`).join('')}${copies ? '[p0][p1]' : ''}amix=inputs=${n + (copies ? 2 : 0)}:normalize=0,alimiter=limit=0.9,loudnorm=I=-18:TP=-2[o]`].join(';');
  mkdirSync(dirname(out), { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), 'vo-crowd-'));
  try {
    const tmp = join(dir, 'crowd.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), ...(copies ? ['-i', files[0]!, '-i', files[files.length - 1]!] : []),
      '-filter_complex', graph, '-map', '[o]', '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync('cp', [tmp, out]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function slice(pcm: Pcm, a: number, b: number): Pcm {
  return { data: pcm.data.slice(Math.max(0, Math.round(a * pcm.rate)), Math.round(b * pcm.rate)), rate: pcm.rate };
}

/** RMS level per frame in dB (frames of `frameSec`). */
export function envelopeDb(pcm: Pcm, frameSec = 0.01): Float64Array {
  const n = Math.max(1, Math.round(frameSec * pcm.rate));
  const out = new Float64Array(Math.ceil(pcm.data.length / n));
  for (let f = 0; f < out.length; f++) {
    let s = 0;
    const end = Math.min(pcm.data.length, (f + 1) * n);
    for (let i = f * n; i < end; i++) s += pcm.data[i]! * pcm.data[i]!;
    out[f] = 10 * Math.log10(s / Math.max(1, end - f * n) + 1e-12);
  }
  return out;
}

/** Runs of frames quieter than `below` dB under the loudest frame, as [start, end] seconds. */
export function quietRuns(env: Float64Array, frameSec: number, below: number): Array<[number, number]> {
  let max = -Infinity;
  for (const v of env) max = Math.max(max, v);
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= env.length; i++) {
    const quiet = i < env.length && env[i]! < max - below;
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      runs.push([start * frameSec, i * frameSec]);
      start = -1;
    }
  }
  return runs;
}

/** Cut leading/trailing silence (frames `below` dB under the peak), then pad with `lead`/`tail` seconds. */
export function trimSilence(pcm: Pcm, below: number, lead: number, tail: number): Pcm {
  const fs = 0.01;
  const env = envelopeDb(pcm, fs);
  let max = -Infinity;
  for (const v of env) max = Math.max(max, v);
  let a = 0;
  let b = env.length - 1;
  while (a < b && env[a]! < max - below) a++;
  while (b > a && env[b]! < max - below) b--;
  const body = slice(pcm, a * fs, (b + 1) * fs).data;
  const out = new Float32Array(Math.round(lead * pcm.rate) + body.length + Math.round(tail * pcm.rate));
  out.set(body, Math.round(lead * pcm.rate));
  return { data: out, rate: pcm.rate };
}

/** Median and 5-95 % range (semitones) of the pitch, by frame autocorrelation. Rough, but enough to compare voices. */
export function pitchStats(pcm: Pcm, fmin = 60, fmax = 600): { median: number; rangeSt: number } | null {
  const win = Math.round(0.04 * pcm.rate);
  const hop = Math.round(0.01 * pcm.rate);
  const env = envelopeDb(pcm, hop / pcm.rate);
  let peak = -Infinity;
  for (const v of env) peak = Math.max(peak, v);
  const f0: number[] = [];
  const lo = Math.floor(pcm.rate / fmax);
  const hi = Math.ceil(pcm.rate / fmin);
  for (let s = 0, f = 0; s + win + hi < pcm.data.length; s += hop, f++) {
    if ((env[f] ?? -Infinity) < peak - 30) continue;
    let e0 = 0;
    for (let i = 0; i < win; i++) e0 += pcm.data[s + i]! ** 2;
    let best = 0;
    let lag = 0;
    for (let L = lo; L <= hi; L++) {
      let c = 0;
      let e1 = 0;
      for (let i = 0; i < win; i++) {
        c += pcm.data[s + i]! * pcm.data[s + i + L]!;
        e1 += pcm.data[s + i + L]! ** 2;
      }
      const r = c / Math.sqrt(e0 * e1 + 1e-12);
      if (r > best) [best, lag] = [r, L];
    }
    if (best > 0.75) f0.push(pcm.rate / lag);
  }
  if (f0.length < 10) return null;
  f0.sort((a, b) => a - b);
  const q = (p: number): number => f0[Math.min(f0.length - 1, Math.floor(p * f0.length))]!;
  return { median: Math.round(q(0.5)), rangeSt: Math.round(12 * Math.log2(q(0.95) / q(0.05)) * 10) / 10 };
}
