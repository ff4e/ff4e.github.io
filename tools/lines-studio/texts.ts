/** What a line says, who says it and how it sounds, from the game's own files. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeSound, FFS_SAMPLE_RATE } from '../../src/audio/ffs.js';
import { parseFft, type FftEntry } from '../../src/data/fft.js';
import { REVIEWED_ENGLISH } from '../../src/data/reviewedEnglishText.js';
import { roomByName } from '../../src/data/roomTable.js';
import { fishOf } from '../../src/core/undoDecisions.js';
import { vectorSubtitleText } from '../../src/render/subtitleChars.js';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const DATA = join(ROOT, 'public', 'data');

export interface Line {
  name: string;
  speaker: string;
  cz: string;
  en: string;
  /** Length of the voice. */
  sec: number;
}

interface Package { id: string; sound: string; entries: Map<string, FftEntry> }
const packages = new Map<string, Package>();
function load(id: string): Package {
  let p = packages.get(id);
  if (!p) {
    const own = id === 'restored' ? join(ROOT, 'public', 'restored', id) : null;
    const entries = parseFft(readFileSync(own ? `${own}.fft` : join(DATA, 'Title', `${id}.fft`)));
    p = { id, sound: own ? `${own}.ffs` : join(DATA, 'Sound', `${id}.ffs`), entries: new Map(entries.map((e) => [e.name, e])) };
    packages.set(id, p);
  }
  return p;
}
/** A room's own package, then the shared edge remarks, then the lines the 1998 packages lost. */
function find(room: string, name: string): { pkg: Package; entry: FftEntry } | null {
  const num = roomByName(room)?.num;
  if (num === undefined) return null;
  for (const id of [String(num).padStart(3, '0'), 'x01', 'restored']) {
    const pkg = load(id);
    const entry = pkg.entries.get(name);
    if (entry) return { pkg, entry };
  }
  return null;
}

const CAST: Record<string, string> = { small: 'little fish', big: 'big fish' };
const scripts = new Map<string, Record<string, { speaker: string }>>();
/** The English dub's script names every speaker; the line's own name tells at least the fish. */
function speakerOf(pkg: string, name: string): string {
  let lines = scripts.get(pkg);
  if (!lines) {
    const file = join(ROOT, 'tools', 'voiceover', 'script', `${pkg}.json`);
    lines = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { lines: Record<string, { speaker: string }> }).lines : {};
    scripts.set(pkg, lines);
  }
  const who = lines[name]?.speaker;
  return who ? (CAST[who] ?? who.replace(/-/g, ' ')) : (['another voice', 'little fish', 'big fish'][fishOf(name)] ?? '');
}

export function line(room: string, name: string): Line | null {
  const f = find(room, name);
  if (!f) return null;
  const { pkg, entry } = f;
  const show = (s: string): string => vectorSubtitleText(s).trim();
  return {
    name,
    speaker: speakerOf(pkg.id, name),
    cz: show(entry.cz.text),
    en: show(REVIEWED_ENGLISH[pkg.id]?.[name] ?? entry.en.text),
    sec: Math.round((entry.delka / FFS_SAMPLE_RATE) * 10) / 10,
  };
}

/** Every line this room has for its fish: what an "alt" decision may pick from. */
export function fishLines(room: string): string[] {
  const num = roomByName(room)?.num;
  if (num === undefined) return [];
  return [...load(String(num).padStart(3, '0')).entries.values()].filter((e) => fishOf(e.name) !== 0 && e.delka > 0).map((e) => e.name);
}

export function wav(room: string, name: string): Buffer | null {
  const f = find(room, name);
  if (!f) return null;
  const pcm = decodeSound(readFileSync(f.pkg.sound), f.entry.zvuk, f.entry.delka);
  const out = Buffer.alloc(44 + pcm.length * 2);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(36 + pcm.length * 2, 4);
  out.write('WAVEfmt ', 8, 'ascii');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(1, 22); // mono
  out.writeUInt32LE(FFS_SAMPLE_RATE, 24);
  out.writeUInt32LE(FFS_SAMPLE_RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36, 'ascii');
  out.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) out.writeInt16LE(pcm[i]!, 44 + i * 2);
  return out;
}
