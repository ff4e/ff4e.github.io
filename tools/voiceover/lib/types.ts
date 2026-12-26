/**
 * Shared types and file locations for the English voice-over pipeline.
 *
 * The split that the whole tool rests on: what a person DECIDES is committed beside this file
 * (cast.json, script/NNN.json, selected/NNN.json, ledger.json); everything ElevenLabs or ffmpeg
 * PRODUCES lives in cache/ (gitignored) and can be regenerated from the committed files. The
 * selected takes are the one exception — speech generation is not deterministic, so a lost
 * cache could not reproduce them — so the selected take of every line is committed too, in
 * takes/NNN/<line>/ (kept in step with selected/ by `saveSelected`).
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const VO_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const REPO_DIR = join(VO_DIR, '..', '..');
export const CACHE_DIR = process.env.VO_CACHE_DIR ?? join(VO_DIR, 'cache');
export const SCRIPT_DIR = join(VO_DIR, 'script');
export const SELECTED_DIR = join(VO_DIR, 'selected');
export const KEPT_DIR = join(VO_DIR, 'takes');
export const CAST_FILE = join(VO_DIR, 'cast.json');
export const LEDGER_FILE = join(VO_DIR, 'ledger.json');

/** Post-processing applied by `vo build` (the Czech recordings carry a cave-like room sound). */
export interface PostSpec {
  /** Reverb decay time of the synthetic impulse response, seconds. */
  rt60: number;
  /** Reverb level added to the dry signal. */
  wet: number;
  /** The file ends where it falls this many dB under its peak — measured on the Czech lines. */
  endTrimDb: number;
  fadeMs: number;
  /**
   * One discrete echo of the dry voice, `echoMs` later at `echoGain` of its level, added before the
   * reverb. The city ruler's announcements in rooms 21 and 26 carry one: a single slap at exactly
   * 300 ms (power cepstrum of the Czech lines, nothing at 600/900 ms), level ~0.22.
   */
  echoMs?: number;
  echoGain?: number;
  /** Share of each echo that comes back again (0 = one echo, 0.5 = repeats fading by half). */
  echoFeedback?: number;
  /** Low-pass on the echo path, Hz: every repeat comes back darker. Unset = as bright as the voice. */
  echoToneHz?: number;
  /** Band-limit the voice itself (a loudspeaker or a pipe): high-pass and low-pass, Hz. Unset = full band. */
  highpassHz?: number;
  lowpassHz?: number;
  /**
   * Robot voice: ring modulation by a sine of `robotHz` (30-60 Hz is the classic metallic robot),
   * mixed in at `robotMix` (0 = off, 1 = fully modulated). A short echo with feedback
   * (echoMs ~5-10, echoFeedback ~0.5) adds the tinny, comb-filtered ring.
   */
  robotHz?: number;
  robotMix?: number;
  /**
   * Speech loudness to match, dB (`speechLevel`): the Czech line's own, set per line by `linePost`, so a
   * whisper stays a whisper and every line sits against the effects as the 1998 mix did.
   */
  matchDb?: number | undefined;
  /** Match each line's loudness to its Czech original (`matchDb`). Off by default: the take plays at its own loudness. */
  matchCzech?: boolean;
  /** Louder (or quieter) than that, dB: a character or line the ear wants above the Czech match. */
  gainDb?: number;
  /** Shift the voice up (or down) this many semitones at the same speed; resonances move too, so up sounds small and thin. */
  pitchSemitones?: number;
}

export interface VoiceSpec {
  /** Bump to re-voice the character: every line recorded with an older version turns stale. */
  version: number;
  /** Account voice name. */
  name: string;
  /** Voice Design prompt and preview text of the chosen design. */
  description: string;
  designText: string;
  designModel: string;
  designSeed: number | null;
  /** The chosen preview. While ElevenLabs keeps it, it recreates the very same voice (`vo voice ensure`). */
  generatedVoiceId: string;
  /** The voice on the account now. It may change when the voice is recreated; the version does not. */
  voiceId: string;
  /** Per-character override of the post-processing. */
  post?: Partial<PostSpec>;
  note?: string;
  /**
   * A person listened to this voice (design previews and samples of its own lines) and accepted
   * it. Only valid for the version it names: a new design must be heard again. Lines of a
   * character are generated only once its voice is approved (`vo voice …`, the voice studio).
   */
  approved?: { version: number; at: string };
  /** What a person wants changed about the voice, from the voice studio, for the next design. */
  feedback?: { note: string; at: string };
  /**
   * The character keeps its 1998 Czech recordings (why, in words). Its lines are never generated,
   * built or packed, and the scenes it appears in are sent without them.
   */
  original?: string;
  /** Spoken by a macOS `say` voice (e.g. Zarvox, Fred) instead of ElevenLabs: generated locally, free; part of the recipe. */
  local?: { voice: string; rate?: number };
  /**
   * More design previews that say every line of this character together with its own voice, mixed
   * into a small crowd (`crowdMix` in audio.ts). Each is put on the account only while it speaks,
   * so a crowd costs no voice slots. A `speaker` entry is another cast voice already on the account
   * (the big fish for "both fish"): no voice is created and the voices are mixed plainly, without
   * the pitch-shifted copies. Part of the line recipe: changing it re-records the lines.
   */
  crowd?: Array<{ generatedVoiceId?: string; note?: string; speaker?: string }>;
  history?: Array<Omit<VoiceSpec, 'history'> & { retired: string }>;
}

export interface Cast {
  /** Speech model. Changing it makes every line stale. */
  model: string;
  /** Text to Dialogue settings for every scene. */
  dialogue: { stability: number; similarity: number };
  post: PostSpec;
  voices: Record<string, VoiceSpec>;
}

export interface ScriptLine {
  /** Key into cast.voices. */
  speaker: string;
  /** Czech subtitle, for reference. */
  cz: string;
  /** The English line as spoken (the FFT subtitle, with the font's ` mapped to '). */
  text: string;
  /** What is sent: `text` with audio tags, punctuation and CAPS emphasis added; the words stay the same. */
  tagged: string;
  /** Length of the Czech recording, seconds (0 for an `added` line). */
  czSec: number;
  /**
   * A line the 1998 game does not have (src/data/addedLines.ts), so with no Czech recording and no
   * FFT entry: `pack` puts it in the English package with both subtitles, `text` and `cz`.
   */
  added?: boolean;
  /** Why the tags are what they are (Czech delivery, scene). */
  note?: string;
  /**
   * Why the English speech check cannot judge this line (German, transliterated Russian, a laugh,
   * a stutter). Its takes are still transcribed for the record but never fail on the words, so a
   * person has to listen to them in the studio.
   */
  unchecked?: string;
  /** Why the spoken text deliberately differs from the subtitle (a spliced "@" token); `vo english` leaves it alone. */
  ownText?: string;
  /** Post-processing for this line only, over the speaker's and the room's (e.g. the afterlife lines of x02). */
  post?: Partial<PostSpec>;
  /** This line louder or quieter, dB, added to its character's `gainDb` (the studio's Lines page). */
  gainDb?: number;
}

export interface Scene {
  id: string;
  /** Line ids in play order. A line may appear in more than one scene. */
  lines: string[];
  /** Delay before each line in 80 ms game ticks, copied from the room script (for the in-game preview). */
  delays?: number[];
  /** Where the delays come from. */
  source?: string;
}

export interface RoomScript {
  room: number;
  name: string;
  lines: Record<string, ScriptLine>;
  scenes: Scene[];
  /** Post-processing overrides for a speaker in this room only (the room's acoustics), over cast.post and the voice's own. */
  post?: Record<string, Partial<PostSpec>>;
  /** Why the room's overrides are what they are. */
  postNote?: string;
}

export interface Selection {
  /** Chosen take id (see takeId in recipe.ts). */
  take: string;
  /** Recipe hash of the line when the take was generated; differs from the current one = stale. */
  recipe: string;
  /** Picked by the pipeline (first take that passed the check), not by a person. */
  auto?: boolean;
  /** Set by `vo retake` or the studio: a person wants a new take of this line. */
  retake?: { note: string; at: string };
  /** A person listened in the studio and approved this take. Void once the recipe changes. */
  approved?: string;
  /**
   * A person's note on what is wrong ("too cheerful, she is annoyed here"), for whoever edits the
   * tags next (`vo corrections` lists them). Unlike `retake`, it asks for no generation by itself.
   */
  correction?: { note: string; at: string };
}

/** Metadata of one generated take of one line (cache/NNN/takes/<line>/<take>.json). */
export interface TakeMeta {
  take: string;
  line: string;
  scene: string;
  recipe: string;
  model: string;
  speaker: string;
  voiceVersion: number;
  voiceId: string;
  settings: Cast['dialogue'];
  seed: number;
  tagged: string;
  createdAt: string;
  /** Seconds in the scene audio the line was cut from. */
  cut: [number, number];
  dur: number;
  check: { asr: string; ok: boolean; reason?: string } | null;
  source?: string;
}

export const roomId = (room: number): string => String(room).padStart(3, '0');
/** Sound packages played in any room, voiced under these pipeline numbers (script/101.json…). */
export const PACKAGES: Readonly<Record<number, string>> = { 100: 'x00', 101: 'x01', 102: 'x02', 103: 'x03', 104: 'restored' };
/** The game's own name for a room's or package's files ('025', 'x01', 'restored'). */
export const pkgId = (room: number): string => PACKAGES[room] ?? roomId(room);
/** A game file of a room or package: the FFT (subtitles) or its sound package (.ffs / .ffs2). */
export const pkgFile = (room: number, ext: 'fft' | 'ffs' | 'ffs2'): string =>
  pkgId(room) === 'restored' ? join(REPO_DIR, 'public', 'restored', `restored.${ext}`)
    : join(REPO_DIR, 'public', 'data', ext === 'fft' ? 'Title' : 'Sound', `${pkgId(room)}.${ext}`);
export const roomCache = (room: number): string => join(CACHE_DIR, roomId(room));
