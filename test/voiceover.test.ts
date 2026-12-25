import { describe, expect, it } from 'vitest';
import { boundaries, pauseCut, wordCut } from '../tools/voiceover/lib/cut.js';
import { generationPlan, plannedScenes, speechCheck } from '../tools/voiceover/lib/generate.js';
import { spokenWords } from '../tools/voiceover/lib/studio.js';
import { lineRecipe, lineState, needsGeneration } from '../tools/voiceover/lib/recipe.js';
import type { Cast, RoomScript, TakeMeta } from '../tools/voiceover/lib/types.js';
import { matchesText } from '../tools/voiceover/lib/whisper.js';
import { REVIEWED_TABLE_PATH, retag, reviewedTableSource } from '../tools/voiceover/lib/english.js';
import { scriptedRooms } from '../tools/voiceover/lib/store.js';
import { pkgFile, pkgId } from '../tools/voiceover/lib/types.js';
import { REVIEWED_ENGLISH } from '../src/data/reviewedEnglishText.js';
import { withReviewedEnglish } from '../src/data/reviewedEnglish.js';
import { parseFft } from '../src/data/fft.js';
import { readFileSync } from 'node:fs';
import { applyPost, postFor } from '../tools/voiceover/lib/reverb.js';
import { speechLevel } from '../tools/voiceover/lib/audio.js';

const voice = (voiceId: string) => ({
  version: 1, name: voiceId, description: '', designText: '', designModel: 'm', designSeed: null, generatedVoiceId: 'g', voiceId,
});
const cast = (): Cast => ({
  model: 'eleven_v4', dialogue: { stability: 0.4, similarity: 0.75 },
  post: { rt60: 1.5, wet: 0.4, endTrimDb: 40, fadeMs: 60 },
  voices: { big: voice('B'), small: voice('S') },
});
const script = (): RoomScript => ({
  room: 1, name: 'T',
  lines: {
    a: { speaker: 'big', cz: '', text: 'Hi.', tagged: '[calm] Hi.', czSec: 1 },
    b: { speaker: 'small', cz: '', text: 'Hey.', tagged: '[cheeky] Hey.', czSec: 1 },
    c: { speaker: 'big', cz: '', text: 'Bye.', tagged: 'Bye.', czSec: 1 },
  },
  scenes: [{ id: 's1', lines: ['a', 'b'] }, { id: 's2', lines: ['b', 'c'] }],
});
const recipes = (c: Cast, s: RoomScript) => Object.fromEntries(Object.keys(s.lines).map((l) => [l, lineRecipe(c, s, l)]));

describe('voice-over recipes decide exactly what is stale', () => {
  it('a tag edit changes only that line', () => {
    const c = cast(), s = script(), before = recipes(c, s);
    s.lines.a!.tagged = '[angry] Hi.';
    const after = recipes(c, s);
    expect([after.a !== before.a, after.b === before.b, after.c === before.c]).toEqual([true, true, true]);
  });
  it('a new voice version changes only that character, a recreated voice id changes nothing', () => {
    const c = cast(), s = script(), before = recipes(c, s);
    c.voices.small!.voiceId = 'S2';
    expect(recipes(c, s)).toEqual(before);
    c.voices.big!.version = 2;
    const after = recipes(c, s);
    expect([after.a !== before.a, after.b === before.b, after.c !== before.c]).toEqual([true, true, true]);
  });
});

describe('voice-over line state', () => {
  const take = (t: string, recipe: string, createdAt: string, ok = true): TakeMeta => ({
    take: t, line: 'a', scene: 's1', recipe, model: 'm', speaker: 'big', voiceVersion: 1, voiceId: 'B',
    settings: { stability: 0.4, similarity: 0.75 }, seed: 1, tagged: '', createdAt, cut: [0, 1], dur: 1,
    check: { asr: '', ok },
  });
  it('moves from stale to ok only through a take with the current recipe', () => {
    expect(lineState({ take: 't1', recipe: 'old' }, 'new', [take('t1', 'old', '1')])).toBe('stale');
    expect(needsGeneration('stale', 'new', [take('t1', 'old', '1')])).toBe(true);
    expect(needsGeneration('stale', 'new', [take('t1', 'old', '1'), take('t2', 'new', '2')])).toBe(false);
    expect(lineState({ take: 't1', recipe: 'r' }, 'r', [take('t1', 'r', '1', false)])).toBe('failing');
  });
  it('a retake waits for a take newer than the request, then for a person', () => {
    const sel = { take: 't1', recipe: 'r', retake: { note: 'says it twice', at: '2026-05-01' } };
    expect(lineState(sel, 'r', [take('t1', 'r', '2026-01-01')])).toBe('retake');
    expect(needsGeneration('retake', 'r', [take('t1', 'r', '2026-01-01')])).toBe(true);
    expect(lineState(sel, 'r', [take('t1', 'r', '2026-01-01'), take('t2', 'r', '2026-06-01')])).toBe('retake-ready');
  });
  it('a line in two scenes is generated once', () => {
    expect(plannedScenes(script(), new Set(['b'])).map((p) => p.scene.id)).toEqual(['s1']);
    expect(plannedScenes(script(), new Set(['a', 'c'])).map((p) => p.scene.id)).toEqual(['s1', 's2']);
  });
  it('a retake in a long scene sends only the line and its neighbours', () => {
    const s = script();
    s.scenes = [{ id: 'long', lines: ['a', 'b', 'c', 'a2'] }];
    s.lines.a2 = { ...s.lines.a!, tagged: 'Again.' };
    expect(plannedScenes(s, new Set(['c']), new Set(['c'])).map((p) => p.scene.lines)).toEqual([['b', 'c', 'a2']]);
    expect(plannedScenes(s, new Set(['c'])).map((p) => p.scene.lines)).toEqual([['a', 'b', 'c', 'a2']]);
  });
});

describe('voice-over scene cutting', () => {
  it('moves a drifted boundary to the real pause near it', () => {
    expect(pauseCut(10.0, [[3, 3.5], [10.4, 10.8], [20, 21]])).toBeCloseTo(10.6);
    expect(pauseCut(10.0, [[3, 3.5]])).toBeNull();
  });
  it('cuts an interruption after the previous line\'s last word, keeping a sigh with the next line', () => {
    const w = [{ a: 31, e: 32.3, w: 'us' }, { a: 32.31, e: 33.04, w: 'or' }, { a: 33.15, e: 33.6, w: 'oh' }];
    expect(wordCut(32.42, 'or', w)).toBeCloseTo(33.09);
    // No pause within 0.8 s of the reported 32.42 (the nearest is 1.5 s later), so word timings decide.
    const b = boundaries([32.42], [[33.9, 34.2]], ['or'], () => w);
    expect(b[0]!.how).toBe('words');
    expect(b[0]!.at).toBeCloseTo(33.09);
  });
  it('moves past a word end Whisper snapped to a whole second, to the pause right after', () => {
    const w = [{ a: 32.34, e: 33.0, w: 'or' }, { a: 33.0, e: 33.6, w: 'oh' }];
    expect(wordCut(32.42, 'or', w, [[33.5, 33.75]])).toBeCloseTo(33.625);
    expect(wordCut(32.42, 'or', w, [[34.0, 34.2]])).toBeCloseTo(33.0);
  });
});

describe('voice-over speech check', () => {
  it('fails a repeated line and a leaked next line, passes spelling variants', () => {
    expect(matchesText('Okay.', 'Okay. Okay.').ok).toBe(false);
    expect(matchesText('Humans call it a backspace key.', 'Humans call it a backspace key. Whatever.').ok).toBe(false);
    expect(matchesText('use the space bar to switch fish.', 'Use the spacebar to switch fish.').ok).toBe(true);
    expect(matchesText("Whatever. It was funnier in Czech. We'll go.", 'Whatever, it was funnier in check. Will go.').ok).toBe(true);
    expect(matchesText('Altar will deny any knowledge', 'Alter will deny any knowledge').ok).toBe(true);
    expect(matchesText("A warrior with braids. It's unheard of!", "Pfft! A warrior with braids! It's unheard of!").ok).toBe(true);
    expect(matchesText('Oh, no!', 'Ugh, oh no!').ok).toBe(true);
    expect(matchesText('Okay.', 'Hmm. Okay. Okay.').ok).toBe(false);
    expect(matchesText('The ship from Lemury has now docked at pier #5.', 'The ship from Lemary has now docked at pier number five.').ok).toBe(true);
    expect(matchesText('I won, you sissy!', 'I won, you city!').ok).toBe(true);
    expect(matchesText('Help!', 'AHHH! HELP!').ok).toBe(true);
    expect(matchesText('This is a steel. Think faaar ahead. Shhhh.', 'This is a steal! Think far ahead. Shh!').ok).toBe(true);
    expect(matchesText('These shipwrecs grow. Outreaching Daniken. Sharkerella. That Compleate Dictionary.',
      'These shipwrecks grow. Outreaching Danakin. SharkaRella. That complete dictionary.').ok).toBe(true);
    expect(matchesText("I can see it now: 'Shell Meets Flowerpot'. That's it.", 'I can see it now. Shell meets flower pot. That\'s it.').ok).toBe(true);
    expect(matchesText('The impact created cave-in! It is in one bathyscaph.', 'The impact created Kaven! It is in one bath-a-scaph.').ok).toBe(true);
    expect(matchesText('And a beatiful one, too.', 'And a beautiful one, too.').ok).toBe(true);
    expect(matchesText("Sure, it's a drakkar. The earliest drakkars.", "Sure, it's a Drakar. The earliest drakars.").ok).toBe(true);
    expect(matchesText('A wreck of civilian airplane Atlantobus.', 'A wreck of civilian airplane Atlanta bus.').ok).toBe(true);
    expect(matchesText("I can't here you. Oh no, not know, Kato. Clouseau speaking.", "I can't hear you. Oh no, not no, Kato. Cluso speaking.").ok).toBe(true);
    expect(matchesText('From bathyscaph to tank. Sea amphibious tank?', 'From bathyscap to tank. See amphibious tank?').ok).toBe(true);
    expect(matchesText('Ahhh, the earliest drakkars of Eric. The great-uncle of Leif, the aunt of Snorr.',
      'Ah, the earliest Dracars of Erik. The great uncle of Leaf, the ant of Snore.').ok).toBe(true);
    expect(matchesText("It's a copy of Feidios' Zeus.", "It's a copy of Phaedeos' Zeus.").ok).toBe(true);
    expect(matchesText("It's a copy of Feidios' Zeus.", "It's a copy of Phaediosis Zeus.").ok).toBe(true);
    expect(matchesText('I am fed up to my gills with its nonsenses.', "I am fed up to my gills with its nonsense's.").ok).toBe(true);
    expect(matchesText('I am fed up to my gills with its nonsenses.', 'I am fed up to my gills with its nonsense.').ok).toBe(false);
    expect(matchesText('Oh, noo...', 'Oh no!').ok).toBe(true);
    expect(matchesText('Shhhh. Too many hints.', 'Shh! Shh! Too many hints.').ok).toBe(false);
    expect(matchesText('Darn it, I can\'t get through.', 'Darn it, I get through.').reason).toBe("missing: can't");
  });

  it('does not fail a line the English check cannot hear, but keeps what it heard', () => {
    const line = { speaker: 'parrot', cz: '', text: 'Jawohl, mein Herr!', tagged: '[barking] Jawohl, mein Herr!', czSec: 1 };
    expect(speechCheck(line, 'Yeah, Walmart, Hare!').ok).toBe(false);
    expect(speechCheck({ ...line, unchecked: 'German' }, 'Yeah, Walmart, Hare!'))
      .toEqual({ asr: 'Yeah, Walmart, Hare!', ok: true, reason: 'not checked: German' });
  });
});


describe('voice-over studio tag edits', () => {
  it('allow tags, punctuation and CAPS, but not different words', () => {
    const was = '[calm, unbothered, dry] I have no idea.';
    expect(spokenWords('[bored] I have NO idea...')).toBe(spokenWords(was));
    expect(spokenWords('[bored] I have NO clue.')).not.toBe(spokenWords(was));
    expect(spokenWords('I`m going')).toBe(spokenWords("I'm going!"));
  });
});

describe('voice-over voice approval gate', () => {
  const withNpc = (): { c: Cast; s: RoomScript } => {
    const c = cast();
    c.voices.big!.approved = { version: 1, at: 'x' };
    c.voices.small!.approved = { version: 1, at: 'x' };
    c.voices.elk = { ...voice('E'), original: 'keeps the Czech recording' };
    c.voices.viking = voice('V');
    const s = script();
    s.lines.e = { speaker: 'elk', cz: '', text: 'Da.', tagged: 'Da.', czSec: 1 };
    s.lines.v = { speaker: 'viking', cz: '', text: 'Row!', tagged: 'Row!', czSec: 1 };
    s.scenes = [{ id: 'fish', lines: ['a', 'e', 'b'] }, { id: 'ship', lines: ['c', 'v'] }];
    return { c, s };
  };
  it('sends scenes without the characters that keep their Czech recording', () => {
    const { c, s } = withNpc();
    const { plan, waiting } = generationPlan(c, s, new Set(['a', 'b', 'e']));
    expect(plan.map((p) => p.scene.lines)).toEqual([['a', 'b']]);
    expect(waiting.size).toBe(0);
  });
  it('holds back a scene until every voice in it is approved, for the current version only', () => {
    const { c, s } = withNpc();
    let r = generationPlan(c, s, new Set(['c', 'v']));
    expect(r.plan).toEqual([]);
    expect([...r.waiting.keys()]).toEqual(['viking']);
    c.voices.viking!.approved = { version: 1, at: 'x' };
    r = generationPlan(c, s, new Set(['c', 'v']));
    expect(r.plan.map((p) => p.scene.id)).toEqual(['ship']);
    c.voices.viking!.version = 2; // a new design must be heard again
    expect(generationPlan(c, s, new Set(['c', 'v'])).plan).toEqual([]);
  });
});

describe('voice-over sync to the reviewed English', () => {
  it('keeps leading tags over the new words', () => {
    expect(retag('[flatly] Yes, it is.', 'Yes, it is.', 'Yes, it is a little weird.')).toBe('[flatly] Yes, it is a little weird.');
    expect(retag('Plain line.', 'Plain line.', 'New line.')).toBe('New line.');
  });
  it('leaves tags inside the line, emphasis and workarounds to a hand edit', () => {
    expect(retag('[dismayed] Ooops! [sighs] A mistake.', 'Ooops! A mistake.', 'Oops! A mistake.')).toBeUndefined();
    expect(retag('[flatly] Yes, it is LITTLE-weird.', 'Yes, it is little weird.', 'Yes, it is a little weird.')).toBeUndefined();
  });
});

describe('voice-over crowd voices', () => {
  it('re-record a character when its crowd changes, and leave ordinary voices alone', () => {
    const base: Cast = { model: 'm', dialogue: { stability: 0.5, similarity: 0.75 }, post: { rt60: 1, wet: 0.4, endTrimDb: 40, fadeMs: 30 },
      voices: { s: { version: 1, name: 'n', description: '', designText: '', designModel: '', designSeed: null, generatedVoiceId: 'g', voiceId: 'v' } } };
    const script: RoomScript = { room: 1, name: 'R', lines: { a: { speaker: 's', cz: '', text: 'Hi.', tagged: 'Hi.', czSec: 1 } }, scenes: [] };
    const plain = lineRecipe(base, script, 'a');
    const crowd = structuredClone(base);
    crowd.voices.s!.crowd = [{ generatedVoiceId: 'x' }];
    expect(lineRecipe(crowd, script, 'a')).not.toBe(plain);
    crowd.voices.s!.crowd = undefined;
    expect(lineRecipe(crowd, script, 'a')).toBe(plain);
  });
});

describe('voice-over room acoustics', () => {
  it('adds an echo that repeats with the feedback and stays off by default', () => {
    const rate = 1000;
    const x = new Float32Array(50);
    x[0] = 0.5;
    const post = { rt60: 0.1, wet: 0, endTrimDb: 60, fadeMs: 10 };
    const echo = applyPost({ data: x, rate }, { ...post, echoMs: 100, echoGain: 0.5, echoFeedback: 0.5 }).data;
    expect(echo[100]).toBeCloseTo(0.25);
    expect(echo[200]).toBeCloseTo(0.125);
    expect(echo[300]).toBeCloseTo(0.0625);
    expect(applyPost({ data: x, rate }, post).data[100] ?? 0).toBe(0);
  });
  it('matches a line to the Czech loudness, within the limits, without clipping', () => {
    const rate = 8000;
    const x = Float32Array.from({ length: rate }, (_, i) => 0.05 * Math.sin(i / 3)); // about -29 dB
    const post = { rt60: 0.1, wet: 0, endTrimDb: 60, fadeMs: 1 };
    const out = applyPost({ data: x, rate }, { ...post, matchDb: -20 }).data;
    expect(speechLevel(out, rate)).toBeCloseTo(-20, 0);
    expect(speechLevel(applyPost({ data: x, rate }, { ...post, matchDb: 10 }).data, rate)).toBeLessThan(-0.5); // +15 dB cap
    expect(Math.max(...applyPost({ data: x.map((v) => v * 18), rate }, { ...post, matchDb: 0 }).data.map(Math.abs))).toBeLessThan(0.98);
  });
  it('ring-modulates the voice for a robot, and leaves it alone when off', () => {
    const rate = 1000;
    const x = new Float32Array(20).fill(0.5);
    const post = { rt60: 0.1, wet: 0, endTrimDb: 60, fadeMs: 1 };
    const robot = applyPost({ data: x, rate }, { ...post, robotHz: 250, robotMix: 1 }).data;
    expect(robot[0]).toBeCloseTo(0);
    expect(robot[1]).toBeCloseTo(0.5);
    expect(robot[3]).toBeCloseTo(-0.5);
    expect(applyPost({ data: x, rate }, { ...post, robotHz: 250, robotMix: 0 }).data[3]).toBeCloseTo(0.5);
  });
  it("adds a line's own loudness to its character's, and leaves the other lines alone", () => {
    const c = cast();
    c.voices.big!.post = { gainDb: 4 };
    const s = script();
    s.lines.a!.gainDb = 1.5;
    expect(postFor(c, s, 'big', 'a').gainDb).toBe(5.5);
    expect(postFor(c, s, 'big', 'c').gainDb).toBe(4);
    expect(postFor(c, s, 'small', 'b').gainDb).toBeUndefined();
  });
});

describe('reviewed English subtitles', () => {
  it('the game table is english.json as it stands (regenerate with `npm run vo -- subtitles`)', () => {
    expect(readFileSync(REVIEWED_TABLE_PATH, 'utf8')).toBe(reviewedTableSource());
  });
  it('every reviewed line reads back from its patched package, and nothing else changes', () => {
    for (const room of scriptedRooms()) {
      const fft = new Uint8Array(readFileSync(pkgFile(room, 'fft')));
      const table = REVIEWED_ENGLISH[pkgId(room)] ?? {};
      const before = parseFft(fft), after = parseFft(withReviewedEnglish(pkgId(room), fft));
      after.forEach((e, i) => {
        const lead = /^ */.exec(before[i]!.en.text)![0];
        expect(e.en.text).toBe(e.name in table ? lead + table[e.name] : before[i]!.en.text);
        expect([e.name, e.cz.text, e.delka, e.en.color]).toEqual([before[i]!.name, before[i]!.cz.text, before[i]!.delka, before[i]!.en.color]);
      });
    }
  });
});
