/**
 * The Czech side: subtitles from the room's FFT, the original line audio from its FFS package,
 * and a few measurements of each Czech delivery that tag drafting starts from.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSound, FFS_SAMPLE_RATE } from '../../../src/audio/ffs.js';
import { parseFft, type FftEntry } from '../../../src/data/fft.js';
import { decode, encode, envelopeDb, pitchStats, quietRuns, seconds, type Pcm } from './audio.js';
import { REPO_DIR, roomCache, roomId } from './types.js';

export function fftEntries(room: number): FftEntry[] {
  return parseFft(readFileSync(join(REPO_DIR, 'public', 'data', 'Title', `${roomId(room)}.fft`)));
}

/** The Czech line as a wav in the cache (decoded once from the original package). */
export function czechWav(room: number, line: string): string {
  const out = join(roomCache(room), 'cz', `${line}.wav`);
  if (existsSync(out)) return out;
  const e = fftEntries(room).find((x) => x.name === line);
  if (!e) throw new Error(`${line} is not in ${roomId(room)}.fft`);
  const ffs = readFileSync(join(REPO_DIR, 'public', 'data', 'Sound', `${roomId(room)}.ffs`));
  const s16 = decodeSound(ffs, e.zvuk, e.delka);
  const data = new Float32Array(s16.length);
  for (let i = 0; i < s16.length; i++) data[i] = s16[i]! / 32768;
  encode({ data, rate: FFS_SAMPLE_RATE }, out);
  return out;
}

export interface CzMeasure {
  line: string; sec: number; db: number; f0: number | null; rangeSt: number | null; sylPerSec: number; pauses: number[];
  z?: { f0?: number; range?: number; db?: number; rate?: number };
}

const VOWELS = /[aeiouyáéěíóúůý]+/gi;

export function measureLine(room: number, line: string, czText: string): CzMeasure {
  const pcm: Pcm = decode(czechWav(room, line), 22050);
  const env = envelopeDb(pcm, 0.01);
  let max = -Infinity;
  for (const v of env) max = Math.max(max, v);
  const loud = [...env].map((v, i) => [v, i] as const).filter(([v]) => v > max - 25);
  const first = loud[0]?.[1] ?? 0;
  const last = loud.at(-1)?.[1] ?? env.length - 1;
  const inner = quietRuns(env.slice(first, last + 1), 0.01, 25).map(([a, b]) => b - a).filter((d) => d >= 0.18);
  const speech = Math.max(0.3, (last - first) * 0.01 - inner.reduce((a, b) => a + b, 0));
  const p = pitchStats(pcm);
  return {
    line, sec: Math.round(seconds(pcm) * 100) / 100,
    db: Math.round((loud.reduce((a, [v]) => a + v, 0) / Math.max(1, loud.length)) * 10) / 10,
    f0: p?.median ?? null, rangeSt: p?.rangeSt ?? null,
    sylPerSec: Math.round(((czText.match(VOWELS)?.length ?? 0) / speech) * 100) / 100,
    pauses: inner.map((d) => Math.round(d * 100) / 100),
  };
}

/** z-scores against the same speaker's other lines: what tells "excited" from "flat" for that actor. */
export function addSpeakerZ(rows: Array<CzMeasure & { speaker: string }>): void {
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.speaker, [...(by.get(r.speaker) ?? []), r]);
  for (const rs of by.values()) {
    if (rs.length < 3) continue;
    const z = (get: (r: CzMeasure) => number | null): ((r: CzMeasure) => number | undefined) => {
      const v = rs.map(get).filter((x): x is number => x !== null);
      const mu = v.reduce((a, b) => a + b, 0) / v.length;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mu) ** 2, 0) / v.length) || 1;
      return (r) => { const x = get(r); return x === null ? undefined : Math.round(((x - mu) / sd) * 10) / 10; };
    };
    const zf = z((r) => r.f0), zr = z((r) => r.rangeSt), zd = z((r) => r.db), zs = z((r) => r.sylPerSec);
    for (const r of rs) {
      r.z = {};
      const put = (k: 'f0' | 'range' | 'db' | 'rate', v: number | undefined): void => { if (v !== undefined) r.z![k] = v; };
      put('f0', zf(r)); put('range', zr(r)); put('db', zd(r)); put('rate', zs(r));
    }
  }
}
