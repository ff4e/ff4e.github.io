/**
 * DELIBERATE DEVIATION (owner's decision): the English subtitles read as reviewed in
 * tools/subtitle-review/english.json, not as the 1998 translation, for every player and with
 * either voice. Only lines whose WORDS changed are replaced (690 or so); the rest, and every
 * Czech subtitle, are the 1998 text. The .fft files are never touched: each package's index is
 * patched in a copy as it arrives (roomLoad.ts), before anything reads it.
 *
 * The table is generated from english.json by `npm run vo -- subtitles`
 * (tools/voiceover/lib/english.ts); test/voiceover.test.ts fails when it is out of date.
 */
import { REVIEWED_ENGLISH } from './reviewedEnglishText.js';

/** FFT record layout (src/data/fft.ts): 48-byte records after a 4-byte count; English text offset at +30, length at +32. */
const REC_SIZE = 48;

/**
 * A copy of an FFT with the English subtitle of the named sounds replaced (FFT text: ASCII, `
 * for ’ and " for …). The new strings are appended to the text blob and the records repointed;
 * each line keeps its colour code and the 1998 lead-in ("M: ").
 */
export function withSubtitles(fftBytes: Uint8Array, subtitles: Readonly<Record<string, string>>): Uint8Array {
  const dv0 = new DataView(fftBytes.buffer, fftBytes.byteOffset, fftBytes.byteLength);
  const count = dv0.getInt32(0, true);
  const textStart = 4 + count * REC_SIZE;
  const extra: number[] = [];
  const repoint: Array<[number, number, number]> = [];
  for (let k = 0; k < count; k++) {
    const base = 4 + k * REC_SIZE;
    const name = String.fromCharCode(...fftBytes.subarray(base + 1, base + 1 + fftBytes[base]!));
    const text = subtitles[name];
    const off = dv0.getInt16(base + 30, true), len = dv0.getInt16(base + 32, true);
    if (text === undefined || len < 2) continue;
    // The original's colour code, its second character and the space before the words ("M: …"),
    // so a reworded line starts exactly where the 1998 one does (Talk drops the first two).
    const orig = String.fromCharCode(...fftBytes.subarray(textStart + off, textStart + off + len));
    const raw = orig.slice(0, 2) + /^ */.exec(orig.slice(2))![0] + text;
    repoint.push([base, fftBytes.length - textStart + extra.length, raw.length]);
    for (const ch of raw) extra.push(ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 63);
  }
  const out = new Uint8Array(fftBytes.length + extra.length);
  out.set(fftBytes);
  out.set(extra, fftBytes.length);
  const dv = new DataView(out.buffer);
  for (const [base, off, len] of repoint) {
    if (off + len > 0x7fff) break; // smallint offsets: leave the rest as they were
    dv.setInt16(base + 30, off, true);
    dv.setInt16(base + 32, len, true);
  }
  return out;
}

/** A package's FFT with the reviewed English subtitles, by the game's package id ('001', 'x01', 'restored'). */
export function withReviewedEnglish(id: string, fftBytes: Uint8Array): Uint8Array {
  const subtitles = REVIEWED_ENGLISH[id];
  return subtitles ? withSubtitles(fftBytes, subtitles) : fftBytes;
}
