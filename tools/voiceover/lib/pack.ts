/**
 * `vo pack`: an English voice package per room, for the game's Voices option
 * (src/audio/voiceLanguage.ts). Written to public/data/Sound/en/ (gitignored; the site's
 * deploy and the app release lanes build them: tools/english-voices.mjs).
 *
 *  - NNN.ffs2  the room's package in the staged format: the built English line where one is
 *              selected, the original Czech segment for every other sound (grunts, effects,
 *              lines not voiced yet), so the room never goes silent.
 *  - NNN.json  English lengths in 22050 Hz samples, patched into the room's FFT `delka` by
 *              the game, because the game times every line by that length. Also the lines the
 *              1998 game does not have (`added`), whole.
 *
 * Segments are encoded like tools/stage-voices.ts encodes the Czech: AAC 48 kbps mono in MP4,
 * 22050 Hz, no metadata, moov first.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFfs2, parseFfs2 } from '../../../src/audio/ffs2.js';
import type { AddedLine } from '../../../src/data/addedLines.js';
import { FFS_SAMPLE_RATE } from '../../../src/audio/ffs.js';
import { decode } from './audio.js';
import { builtLine, buildRoom } from './build.js';
import { fftEntries } from './czech.js';
import { keepSelected, loadCast, loadScript, loadSelected } from './store.js';
import { REPO_DIR, pkgFile, pkgId } from './types.js';

export const PACK_DIR = join(REPO_DIR, 'public', 'data', 'Sound', 'en');

function aac(src: string, tmp: string): Uint8Array {
  const out = join(tmp, 'seg.m4a');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-ar', String(FFS_SAMPLE_RATE), '-ac', '1', '-c:a', 'aac', '-b:a', '48k',
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-movflags', '+faststart', out]);
  const bytes = new Uint8Array(readFileSync(out));
  rmSync(out, { force: true });
  return bytes;
}

/** An FFT with only the records of the English lines (their English lengths), and the same text blob. */
function supplementFft(fft: Buffer, lengths: Readonly<Record<string, number>>): Uint8Array {
  const count = fft.readInt32LE(0), recs: Buffer[] = [];
  for (let k = 0; k < count; k++) {
    const rec = Buffer.from(fft.subarray(4 + k * 48, 4 + (k + 1) * 48));
    const n = lengths[rec.toString('latin1', 1, 1 + rec[0]!)];
    if (n !== undefined) { rec.writeInt32LE(n, 44); recs.push(rec); }
  }
  const head = Buffer.alloc(4);
  head.writeInt32LE(recs.length);
  return Buffer.concat([head, ...recs, fft.subarray(4 + count * 48)]);
}

/** Text as the voice says it, in the FFT's own characters: ASCII, ` for an apostrophe or closing quote, " for an ellipsis. */
export const fftText = (s: string): string => s.replace(/\.\.\.|\u2026/g, '"').replace(/['\u2019\u201d]/g, '`').replace(/[\u2018\u201c]/g, "'");
/** Wording only, so a subtitle is replaced only where the words changed, not its quote style. */
export const words = (s: string): string => s.replace(/["`'\u2018\u2019\u201c\u201d\u2026.]/g, '').replace(/\s+/g, ' ').trim();

export function packRoom(room: number): { english: number; czech: number; file: string; subtitles: number } {
  keepSelected(room); // the committed takes follow what the game is given
  buildRoom(room);
  const nnn = pkgId(room);
  // x00 still ships as the raw 1998 .ffs: its other sounds are decoded and encoded like the rest.
  const raw = !existsSync(pkgFile(room, 'ffs2'));
  const czech = new Uint8Array(readFileSync(pkgFile(room, raw ? 'ffs' : 'ffs2')));
  const index = raw ? null : parseFfs2(czech);
  const sel = loadSelected(room);
  const cast = loadCast();
  const script = loadScript(room);
  // Characters that keep their 1998 recording (cast.json `original`) are packed in Czech.
  const english = (name: string): boolean => {
    const l = script.lines[name];
    return !!l && !cast.voices[l.speaker]?.original;
  };
  const tmp = mkdtempSync(join(tmpdir(), 'vo-pack-'));
  const segments: Array<{ zvuk: number; body: Uint8Array }> = [];
  const lengths: Record<string, number> = {};
  const subtitles: Record<string, string> = {};
  const added: Record<string, AddedLine> = {};
  let englishCount = 0;
  try {
    const entries = fftEntries(room);
    for (const e of entries) {
      if (e.delka <= 0) continue;
      const built = builtLine(room, e.name);
      if (english(e.name) && sel[e.name] && existsSync(built)) {
        segments.push({ zvuk: e.zvuk, body: aac(built, tmp) });
        lengths[e.name] = decode(built, FFS_SAMPLE_RATE).data.length;
        const l = script.lines[e.name]!;
        // The subtitle shows what is spoken; untouched where the words are the 1998 ones, absent or a spliced token.
        if (e.en.text && !l.ownText && words(fftText(l.text)) !== words(e.en.text)) subtitles[e.name] = fftText(l.text);
        englishCount++;
        continue;
      }
      if (!index) continue; // a raw package keeps its own sounds; only a supplement of English lines is written
      const seg = index.segments.get(e.zvuk);
      if (!seg) throw new Error(`${nnn}.ffs2 has no segment for ${e.name}`);
      segments.push({ zvuk: e.zvuk, body: czech.slice(seg.offset, seg.offset + seg.length) });
    }
    let zvuk = Math.max(...entries.map((e) => e.zvuk));
    for (const [name, l] of Object.entries(script.lines)) {
      const built = builtLine(room, name);
      if (!l.added || !sel[name] || !existsSync(built)) continue;
      const colour = { small: 'M', big: 'V' }[l.speaker];
      if (!colour) throw new Error(`${name}: an added line needs a subtitle colour for "${l.speaker}"`);
      segments.push({ zvuk: ++zvuk, body: aac(built, tmp) });
      lengths[name] = decode(built, FFS_SAMPLE_RATE).data.length;
      added[name] = { zvuk, cz: `${colour}: ${fftText(l.cz)}`, en: `${colour}: ${fftText(l.text)}` };
      englishCount++;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  mkdirSync(PACK_DIR, { recursive: true });
  const file = join(PACK_DIR, `${nnn}.ffs2`);
  writeFileSync(file, buildFfs2(FFS_SAMPLE_RATE, segments));
  if (raw) writeFileSync(join(PACK_DIR, `${nnn}.fft`), supplementFft(readFileSync(pkgFile(room, 'fft')), lengths));
  writeFileSync(join(PACK_DIR, `${nnn}.json`), JSON.stringify({ lengths, subtitles, ...(Object.keys(added).length ? { added } : {}), ...(raw ? { supplement: true } : {}) }, null, 1) + '\n');
  return { english: englishCount, czech: segments.length - englishCount, file, subtitles: Object.keys(subtitles).length };
}
