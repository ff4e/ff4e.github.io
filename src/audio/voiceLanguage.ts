/**
 * TEMPORARY dev switch: `?voice=en` plays the English voice-over (tools/voiceover) in the rooms
 * that have an English package, and the Czech everywhere else. Nothing changes without the
 * parameter, and the English packages are not committed or deployed — `npm run vo -- pack`
 * writes them into public/data/Sound/en/ (gitignored) on the machine that runs it.
 *
 * An English line is usually a different length from the Czech one, and the game times a
 * line by its FFT `delka` (when the next queued line may start, lip-sync, the cutscene's
 * waits) — so the package comes with a table of English lengths, patched into a copy of the
 * room's FFT. The 1998 files are never touched.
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
 * The English package of a room and its length table, or null when it has none — absence is
 * the design (only rooms someone has packed have one), so the room keeps its Czech voices.
 * `niceToHave`: a dev switch must never be able to fail a room entry.
 */
export async function fetchEnglishVoices(nnn: string): Promise<{ body: Uint8Array; lengths: Record<string, number> } | null> {
  try {
    const [b, l] = await Promise.all([
      optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.ffs2`, 'niceToHave'),
      optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.json`, 'niceToHave', { expect: 'json' }),
    ]);
    if (!b || !l) return null;
    const body = new Uint8Array(await b.arrayBuffer());
    // The dev server answers a missing file with the app's index.html, so check what came back.
    if (String.fromCharCode(...body.subarray(0, 4)) !== 'FFS2') return null;
    return { body, lengths: (await l.json()) as Record<string, number> };
  } catch {
    return null;
  }
}
