/**
 * Changing the voice language mid-game: the VOICES row of the Options face.
 *
 * The language decides which packages are fetched, and by the time the player can open Options,
 * the globals (x00's cheers, x01-x03, the restored lines) and the room's own package are already
 * in. So every install is noted here with its language and a way to repeat it, and a switch
 * sets the language for everything fetched from now on and then repeats what is in another
 * one, the room first, because the room is what the player hears next. Nothing stops while it
 * does: until a package is replaced, the old one keeps playing, and a line that is already
 * sounding finishes in the language it started in.
 *
 * Switches are run one after another. Each reload reads the language when it runs, not when it
 * was asked for, so a quick Czech-English-Czech does the work once and ends where the player did.
 * A failed reload is not caught: like any other asset failure after boot, it reaches the failure
 * screen (loadingUi.ts), rather than leaving the game quietly speaking the other language.
 */
import { englishFft, fetchEnglishVoices, setVoiceLanguage, voiceLanguage } from '../audio/voiceLanguage.js';
import type { VoiceLanguage } from '../core/settings.js';
import { parseFft } from '../data/fft.js';
import { audio } from './audioEngine.js';
import { curNum } from './art.js';
import { setFftEntries } from './gameState.js';
import { roomVoicesReady } from './roomLoad.js';

/**
 * The room's voices in `lang`: the bodies and the FFT that times them. English where the room has
 * an English package, with its lengths and spoken wording patched into a copy of the Czech FFT
 * (voiceLanguage.ts); the Czech bodies otherwise, which are then not fetched for nothing.
 */
export async function roomVoices(
  lang: VoiceLanguage, nnn: string, czFft: Uint8Array, czech: () => Promise<Uint8Array>,
): Promise<{ body: Uint8Array; fft: Uint8Array }> {
  const en = lang === 'en' ? await fetchEnglishVoices(nnn) : null;
  if (en) return { body: en.body, fft: englishFft(czFft, en) };
  return { body: await czech(), fft: czFft };
}

interface RoomVoicesIn {
  readonly num: number;
  readonly nnn: string;
  /** The room's FFT as it came, before any English was patched in. */
  readonly czFft: Uint8Array;
  readonly lang: VoiceLanguage;
  readonly czech: () => Promise<Uint8Array>;
}

/** The room package that is in, noted by `loadRoomVoices` as it installs it. */
let roomIn: RoomVoicesIn | null = null;
export function noteRoomVoices(r: RoomVoicesIn): void {
  roomIn = r;
}

/** The global packages that are in: their language and how to install them again. */
const globalsIn = new Map<string, { lang: VoiceLanguage; install: () => Promise<void> }>();

/**
 * Note a global package `requireSoundPkg` has installed in `lang`. If the language changed while
 * it was coming, what is in is the old one, so it is installed again.
 */
export async function noteGlobalVoices(id: string, lang: VoiceLanguage, install: () => Promise<void>): Promise<void> {
  globalsIn.set(id, { lang, install });
  if (voiceLanguage() !== lang) await install();
}

/**
 * Put the current room's voices in the current language, if they are in another one. Waits for
 * an entry in progress first, so a switch made while its voices are coming reloads them after.
 */
async function reloadRoomVoices(): Promise<void> {
  await roomVoicesReady;
  const r = roomIn;
  const lang = voiceLanguage();
  if (!r || r.num !== curNum || r.lang === lang) return;
  const v = await roomVoices(lang, r.nnn, r.czFft, r.czech);
  if (roomIn !== r || curNum !== r.num) return; // a newer entry put its own in
  const pkg = await audio.prepare(r.nnn, v.fft, v.body); // decoded first: see loadRoomVoices
  if (roomIn !== r || curNum !== r.num) return;
  setFftEntries(parseFft(v.fft));
  audio.installRoom(pkg);
  roomIn = { ...r, lang };
}

async function reloadGlobalVoices(): Promise<void> {
  for (const g of globalsIn.values()) {
    if (g.lang !== voiceLanguage()) await g.install(); // one at a time: x02 and x03 decode to ~45 MB
  }
}

let switching: Promise<void> = Promise.resolve();

/** Speak `lang` from now on, and reload what is in. Resolves once every package is in `lang`. */
export function switchVoices(lang: VoiceLanguage): Promise<void> {
  setVoiceLanguage(lang);
  const run = switching.catch(() => {}).then(async () => {
    await reloadRoomVoices();
    await reloadGlobalVoices();
  });
  switching = run;
  return run;
}

/** Resolves once every switch asked for so far is done, failed or not (for the probes). */
export function voicesSwitched(): Promise<void> {
  return switching.catch(() => {});
}
