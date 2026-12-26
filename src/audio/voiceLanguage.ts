/**
 * The voice language: the player's VOICES setting (Options). English plays the English voice-over
 * (tools/voiceover) in every package that has an English version, and the Czech everywhere else,
 * so a build without the English packages (a dev tree that never packed them) speaks Czech either
 * way. The English packages are not committed: `npm run vo -- pack` (or the site's deploy and the
 * app release lanes, `npm run build:voices-en`) builds them from tools/voiceover/takes into
 * public/data/Sound/en/.
 *
 * An English line is usually a different length from the Czech one, and the game times a
 * line by its FFT `delka` (when the next queued line may start, lip-sync, the cutscene's
 * waits) — so the package comes with a table of English lengths, patched into a copy of the
 * room's FFT. The English subtitle of a line whose wording the voice-over changed is swapped
 * in the same copy, so the subtitle shows what is spoken. So are the few lines only the English
 * voice-over has (data/addedLines.ts). The 1998 files are never touched.
 */
import { optionalAsset } from '../render/assetFetch.js';
import { withSubtitles } from '../data/reviewedEnglish.js';
import { withAddedLines, type AddedLine } from '../data/addedLines.js';
import type { VoiceLanguage } from '../core/settings.js';

export const ENGLISH_VOICE_DIR = '/data/Sound/en';

/**
 * The language packages are loaded in from now on. Set from the player's settings before boot
 * loads the first package, and by the Options switch (src/app/voiceSwitch.ts), which then
 * reloads what is already in.
 */
let language: VoiceLanguage = 'cz';
export const voiceLanguage = (): VoiceLanguage => language;
export function setVoiceLanguage(l: VoiceLanguage): void {
  language = l;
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

export interface EnglishTable {
  lengths: Record<string, number>;
  subtitles: Record<string, string>;
  added: Record<string, AddedLine>;
}

/** The FFT as English voices need it: their added lines, their lengths and, where the wording changed, their subtitles. */
export const englishFft = (fftBytes: Uint8Array, en: EnglishTable): Uint8Array =>
  withSubtitles(withVoiceLengths(withAddedLines(fftBytes, en.added), en.lengths), en.subtitles);

/**
 * Lines a fetched English package voices; their loudness is set in tools/voiceover, not boosted here.
 * Only while English is the language: switched back, every package is reloaded in Czech.
 */
const englishVoiced = new Set<string>();
export const isEnglishVoiced = (name: string): boolean => language === 'en' && englishVoiced.has(name);

/**
 * The English package of a room and its length table, or null when it has none — absence is
 * the design (a build that does not carry them), so the room keeps its Czech voices.
 * `niceToHave`: an optional voice-over must never be able to fail a room entry.
 */
export async function fetchEnglishVoices(nnn: string): Promise<(EnglishTable & { body: Uint8Array; supplementFft?: Uint8Array }) | null> {
  try {
    const [b, l] = await Promise.all([
      optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.ffs2`, 'niceToHave'),
      optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.json`, 'niceToHave', { expect: 'json' }),
    ]);
    if (!b || !l) return null;
    const body = new Uint8Array(await b.arrayBuffer());
    // The dev server answers a missing file with the app's index.html, so check what came back.
    if (String.fromCharCode(...body.subarray(0, 4)) !== 'FFS2') return null;
    const j = (await l.json()) as Partial<EnglishTable> & { supplement?: boolean };
    // A package that ships raw (x00, the effects) gets only a supplement: its English lines with an
    // FFT of just those, installed ahead of the untouched original (see requireSoundPkg).
    const f = j.supplement ? await optionalAsset(`${ENGLISH_VOICE_DIR}/${nnn}.fft`, 'niceToHave') : null;
    if (j.supplement && !f) return null;
    const lengths = j.lengths ?? (j as Record<string, number>);
    for (const name of Object.keys(lengths)) englishVoiced.add(name);
    return { body, lengths, subtitles: j.subtitles ?? {}, added: j.added ?? {},
      ...(f ? { supplementFft: new Uint8Array(await f.arrayBuffer()) } : {}) };
  } catch {
    return null;
  }
}
