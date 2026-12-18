/**
 * TEMPORARY dev switch: `?voice=en` plays the English voice-over (tools/voiceover) in the rooms
 * that have an English package, and the Czech everywhere else. Nothing changes without the
 * parameter, and the English packages are not committed or deployed — `npm run vo -- pack`
 * writes them into public/data/Sound/en/ (gitignored) on the machine that runs it.
 *
 * An English line is usually a different length from the Czech one, and the game times a
 * line by its FFT `delka` (when the next queued line may start, lip-sync, the cutscene's
 * waits) — so the package comes with a table of English lengths, patched into a copy of the
 * room's FFT. The English subtitle of a line whose wording the voice-over changed is swapped
 * in the same copy, so the subtitle shows what is spoken. The 1998 files are never touched.
 */
import { optionalAsset } from '../render/assetFetch.js';

export const VOICE_PARAM = 'voice';
export const ENGLISH_VOICE_DIR = '/data/Sound/en';

/** Is `?voice=en` on the page URL? Read lazily, never at module scope. */
export function englishVoicesRequested(search: string = globalThis.location?.search ?? ''): boolean {
  try {
    return new URLSearchParams(search).get(VOICE_PARAM) === 'en';
  } catch {
    return false;
  }
}

/** FFT record layout (src/data/fft.ts): 48-byte records after a 4-byte count; name at +1, delka at +44. */
const REC_SIZE = 48;

/** A copy of an FFT with the `delka` of the named sounds replaced (sample counts at 22050 Hz). */
export function withVoiceLengths(fftBytes: Uint8Array, lengths: Readonly<Record<string, number>>): Uint8Array {
  const out = fftBytes.slice();
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const count = dv.getInt32(0, true);
  for (let k = 0; k < count; k++) {
    const base = 4 + k * REC_SIZE;
    const name = String.fromCharCode(...out.subarray(base + 1, base + 1 + out[base]!));
    const n = lengths[name];
    if (n !== undefined && n > 0) dv.setInt32(base + 44, Math.round(n), true);
  }
  return out;
}

/**
 * A copy of an FFT with the English subtitle of the named sounds replaced (FFT text: ASCII, `
 * for ’ and " for …). The new strings are appended to the text blob and the records repointed;
 * the colour code of each line is kept.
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
    const raw = String.fromCharCode(fftBytes[textStart + off]!) + ' ' + text;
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

/** The FFT as English voices need it: their lengths and, where the wording changed, their subtitles. */
export const englishFft = (fftBytes: Uint8Array, en: { lengths: Record<string, number>; subtitles: Record<string, string> }): Uint8Array =>
  withSubtitles(withVoiceLengths(fftBytes, en.lengths), en.subtitles);

/** Lines a fetched English package voices; their loudness is set in tools/voiceover, not boosted here. */
const englishVoiced = new Set<string>();
export const isEnglishVoiced = (name: string): boolean => englishVoiced.has(name);

/**
 * The English package of a room and its length table, or null when it has none — absence is
 * the design (only rooms someone has packed have one), so the room keeps its Czech voices.
 * `niceToHave`: a dev switch must never be able to fail a room entry.
 */
export async function fetchEnglishVoices(nnn: string): Promise<{ body: Uint8Array; lengths: Record<string, number>; subtitles: Record<string, string>; supplementFft?: Uint8Array } | null> {
  try {
    const [b, l] = await Promise.all([
      optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.ffs2`, 'niceToHave'),
      optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.json`, 'niceToHave', { expect: 'json' }),
    ]);
    if (!b || !l) return null;
    const body = new Uint8Array(await b.arrayBuffer());
    // The dev server answers a missing file with the app's index.html, so check what came back.
    if (String.fromCharCode(...body.subarray(0, 4)) !== 'FFS2') return null;
    const j = (await l.json()) as { lengths?: Record<string, number>; subtitles?: Record<string, string>; supplement?: boolean };
    // A package that ships raw (x00, the effects) gets only a supplement: its English lines with an
    // FFT of just those, installed ahead of the untouched original (see requireSoundPkg).
    const f = j.supplement ? await optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.fft`, 'niceToHave') : null;
    if (j.supplement && !f) return null;
    const lengths = j.lengths ?? (j as Record<string, number>);
    for (const name of Object.keys(lengths)) englishVoiced.add(name);
    return { body, lengths, subtitles: j.subtitles ?? {},
      ...(f ? { supplementFft: new Uint8Array(await f.arrayBuffer()) } : {}) };
  } catch {
    return null;
  }
}
