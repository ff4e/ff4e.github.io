/**
 * Local speech check with whisper.cpp (`brew install whisper-cpp` + a ggml model, default
 * ~/.cache/whisper-cpp/ggml-small.en.bin, override with VO_WHISPER_MODEL). Nothing leaves the machine.
 *
 * It catches the failures the pilot actually hit: a repeated line ("Okay. Okay."), the NEXT
 * line's text spoken after this one, a word lost at a cut, and a tag read out loud. It cannot
 * judge acting — that is what the review page is for.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const MODEL = process.env.VO_WHISPER_MODEL ?? join(homedir(), '.cache', 'whisper-cpp', 'ggml-small.en.bin');

export function whisperAvailable(): boolean {
  return existsSync(MODEL) && spawnSync('whisper-cli', ['--help']).status === 0;
}

function run(path: string, extra: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'vo-asr-'));
  try {
    const wav = join(dir, 'a.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path, '-ar', '16000', '-ac', '1', wav]);
    return execFileSync('whisper-cli', ['-m', MODEL, '-f', wav, '-np', '-l', 'en', ...extra], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const transcribe = (path: string): string => run(path, ['-nt']).split(/\s+/).join(' ').trim();

/** Word timings, for cutting where there is no pause (one speaker interrupting the other). */
export function words(path: string): Array<{ a: number; e: number; w: string }> {
  const out: Array<{ a: number; e: number; w: string }> = [];
  const ts = (s: string): number => s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  for (const m of run(path, ['-ml', '1', '-sow']).matchAll(/\[(\S+) --> (\S+)\]\s+(\S.*)/g)) {
    const w = normWord(m[3]!);
    if (w) out.push({ a: ts(m[1]!), e: ts(m[2]!), w });
  }
  return out;
}

// Whisper spells some words differently from the script; these are the same sound.
const SAME: Readonly<Record<string, string>> = { check: 'czech', will: "we'll", ooops: 'oops', oooh: 'oh', alter: 'altar',
  steal: 'steel', faaar: 'far', shhhh: 'shh', shhh: 'shh',
  // the FFT's own spellings (room 4): said as the ordinary word or name
  shipwrecks: 'shipwrecs', complete: 'compleate', danakin: 'daniken', sharkarella: 'sharkerella',
  // room 7: an article-less "cave-in" heard as one word, and "bathyscaph" heard as "bath-a-scaph" (compared joined)
  kaven: 'cavein', caven: 'cavein', bathyscaph: 'bathascaph',
  // room 12: the FFT's "beatiful"; room 13: the Czech spelling of drakkar
  beautiful: 'beatiful', drakar: 'drakkar', drakars: 'drakkars',
  // room 14: the plane "Atlantobus" heard as "Atlanta bus" (compared joined)
  atlanta: 'atlanto',
  // room 15: the FFT's homophone typos "I can't here you" and "not know" (for now), said as written; and a name
  hear: 'here', know: 'no', cluso: 'clouseau',
  // room 16: bathyscaph written without its h, and the homophone "see" for "sea"
  bathyscap: 'bathascaph', see: 'sea',
  // room 17: Norse names and a drawn-out sigh as Whisper writes them, and "aunt" said the American way
  dracars: 'drakkars', erik: 'eric', leaf: 'leif', snore: 'snorr', ant: 'aunt', ahhh: 'ah',
  // room 23: the FFT's "Feidios'" (Phidias), and its possessive said "Feidios's" as one word
  phaedeos: 'feidios', phaediosis: 'feidios',
  // room 24: the FFT's plural "nonsenses", heard as a possessive
  "nonsense's": 'nonsenses',
  // room 26: a drawn-out "Oh, noo..."
  noo: 'no',
  // the death and chatter packages: drawn-out words written short
  nooo: 'no', hmmm: 'hmm', hellooo: 'hello' };
// rooms 19 and 21: names and shouted calls as Whisper writes them
Object.assign(SAME as Record<string, string>, {
  lemary: 'lemury', lemure: 'lemury', demicles: 'demikuls', fisherman: 'fishermen', "dragon's": 'dragons',
  shank: 'sank', city: 'sissy',
  // the reviewed English (tools/subtitle-review): British spelling, the bathyscaph as Whisper hears it, two names, and
  // the cut-off "nuthou..." heard as "nut how" (compared joined)
  favourite: 'favorite', bathyscaphe: 'bathascaph', bathaskaf: 'bathascaph', scaff: 'scaph', eduard: 'edward',
  demilukes: 'demelux', nuthou: 'nuthow',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  // room 71's hour count, word by word: Whisper writes numbers as digits, "two hundred" as "200" (compared joined)
  eleven: '11', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17',
  eighteen: '18', nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70',
  eighty: '80', ninety: '90', hundred: '00',
  // room 29: "Their what?" said alone, with nothing to tell Whisper which of the three homophones it is
  "they're": 'their', there: 'their',
  // room 31: the snail rhyme's made-up "Shalimuddy", heard as "Shally/Shelly Moody" (compared joined)
  shally: 'shali', shelly: 'shali', moody: 'muddy',
  // room 38: "a twelve-inch display" written "12-inch"
  twelve: '12',
  // room 40: a stressed "why TWO?" alone, heard as its homophone
  too: '2',
  // room 43: "all right" written as one word (compared joined)
  alright: 'allright',
  // room 45: "the parrot's skeleton", its s running into the s of skeleton
  "parrot's": 'parrot',
  // room 49: "one hundred and forty-four squares" written "144" (compared joined; one, hundred and forty map as above)
  '144': '100and404',
  // room 51: "escargots" written the English way (all three design previews)
  escargoes: 'escargots', escargos: 'escargots',
  // room 52: the made-up "ultramezon" spelled the usual way, as one word or two (compared joined)
  ultrameson: 'ultramezon', meson: 'mezon',
  // room 57: a long hush, "Shhhhh", which Whisper writes with fewer h's
  shhhhh: 'shh',
  // room 59: the made-up god "Shelloxuatl", spelled two ways in three takes
  sheluxuatl: 'shelloxuatl', sheloxuatl: 'shelloxuatl',
  // room 60: "one hundred and nine objects" written "109" (compared joined), and "our player's obviously had",
  // the contraction of "has" heard as a plural
  '109': '100and9', players: "player's",
  // room 62: "pollywog" in its other spelling, the made-up "amphoraware" heard as "M4Aware", and "darned stuff",
  // its d running into the s
  polywog: 'pollywog', m4aware: 'amphoraware', darn: 'darned',
  // room 66: two ZX Spectrum games, Knight Lore and Manic Miner, heard as their homophones
  night: 'knight', minor: 'miner',
  // room 68: numbers written as digits, and "antediluvian" heard as "anti-deluvian" (compared joined)
  '95': '905', anti: 'ante', deluvian: 'diluvian',
  // room 70: the floppy "disk" in its other spelling, and "thirty-five-foot" written "35-foot"
  disc: 'disk', '35': '305',
  // room 71: "heroine", which sounds exactly like its homophone
  heroin: 'heroine',
  // room 72: "fiftieth" written "50th", and "the magazine Score", its s running into the s of Score
  '50th': 'fiftieth', "magazine's": 'magazine',
});
export const normWord = (w: string): string => {
  // Apostrophes at a word's edge are quotation marks ('Shell Meets Flowerpot'), not part of the word.
  const x = w.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9']/g, '').replace(/^'+|'+$/g, '');
  return SAME[x] ?? x;
};
// "pier #5" is read "pier number five"
const words_ = (s: string): string[] => s.replace(/-/g, ' ').replace(/#\s*(?=\d)/g, 'number ').split(/\s+/).map(normWord).filter(Boolean);

/** Does the transcript say the line — no more, no less? Word-for-word, ignoring spaces inside words ("spacebar"). */
/**
 * Non-words a rough, characterful delivery adds on its own (a grunt before "A warrior with braids").
 * Dropped from what was heard when the line itself does not contain them; anything that is a real
 * word ("oh", "no") still counts, so a repeated or leaked line still fails.
 */
const GRUNTS: ReadonlySet<string> = new Set(['ah', 'hmm', 'hm', 'huh', 'heh', 'pfft', 'pff', 'ugh', 'uh', 'um', 'eh', 'mm', 'hmph', 'tsk', 'pah']);

export function matchesText(expected: string, heard: string): { ok: boolean; reason?: string } {
  const e = words_(expected);
  const h = words_(heard).filter((w) => !GRUNTS.has(w) || e.includes(w));
  if (e.join('') === h.join('')) return { ok: true };
  if (h.length > e.length) return { ok: false, reason: `extra words: ${h.filter((w) => !e.includes(w)).join(' ') || 'repeated text'}` };
  const missing = e.filter((w) => !h.includes(w));
  return { ok: false, reason: missing.length ? `missing: ${missing.join(' ')}` : 'different words' };
}
