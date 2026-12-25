/**
 * Recipe hashing — how the pipeline knows what is out of date.
 *
 * A line's RECIPE is everything that should change how it sounds: the model, the character's
 * voice version, the dialogue settings and the line's own tagged text. A take remembers the
 * recipe it was made with, so editing a tag, re-voicing a character (version + 1) or switching
 * model makes exactly the affected selections stale and nothing else. The partner lines of a
 * scene are deliberately NOT part of a line's recipe: re-recording the big fish must not
 * invalidate a small-fish take the user already chose.
 *
 * The voice id is not in the recipe either: recreating a lost voice from its design preview
 * gives a new id for the same voice.
 */
import { createHash } from 'node:crypto';
import type { Cast, RoomScript, Scene, Selection, TakeMeta } from './types.js';

const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');

export function lineRecipe(cast: Cast, script: RoomScript, lineId: string): string {
  const line = script.lines[lineId];
  if (!line) throw new Error(`unknown line ${lineId}`);
  const voice = cast.voices[line.speaker];
  if (!voice) throw new Error(`line ${lineId}: speaker "${line.speaker}" is not in cast.json`);
  // `crowd` is undefined for an ordinary voice, and JSON drops it, so its recipes are unchanged.
  return sha({ model: cast.model, speaker: line.speaker, version: voice.version, settings: cast.dialogue, tagged: line.tagged,
    crowd: voice.crowd?.map((c) => c.generatedVoiceId ?? c.speaker), local: voice.local })
    .slice(0, 12);
}

/** Id of one scene generation; every line cut from it shares it. */
export function takeId(cast: Cast, script: RoomScript, scene: Scene, seed: number): string {
  const inputs = scene.lines.map((id) => {
    const l = script.lines[id]!;
    return { id, speaker: l.speaker, version: cast.voices[l.speaker]?.version, tagged: l.tagged };
  });
  return sha({ scene: scene.id, model: cast.model, settings: cast.dialogue, seed, inputs }).slice(0, 10);
}

/** Stable per-scene base seed, so a first generation is repeatable; retakes add the attempt number. */
export function sceneSeed(room: number, sceneId: string, attempt: number): number {
  return (parseInt(sha({ room, sceneId }).slice(0, 7), 16) % 1_000_000) + attempt;
}

export type LineState = 'ok' | 'missing' | 'stale' | 'failing' | 'retake' | 'retake-ready' | 'original';

/**
 * State of one line given its selection and the takes in the cache.
 *  ok           selected take matches the current recipe and passed the check
 *  missing      nothing selected yet
 *  stale        the selected take was made with an older recipe
 *  failing      the selected take failed the speech check
 *  retake       a person asked for a new take and none newer exists yet
 *  retake-ready new takes exist since the request; waiting for a person to choose
 *  original     the character keeps its 1998 Czech recording (set by roomLines from cast.json)
 */
export function lineState(sel: Selection | undefined, recipe: string, takes: readonly TakeMeta[]): LineState {
  if (sel?.retake) {
    const fresh = takes.some((t) => t.recipe === recipe && t.createdAt > sel.retake!.at && t.check?.ok !== false);
    return fresh ? 'retake-ready' : 'retake';
  }
  if (!sel) return 'missing';
  if (sel.recipe !== recipe) return 'stale';
  const t = takes.find((x) => x.take === sel.take);
  if (!t) return 'missing';
  if (t.check && !t.check.ok) return 'failing';
  return 'ok';
}

/** A person approved this version of the character's voice. */
export const isVoiceApproved = (v: { version: number; approved?: { version: number } } | undefined): boolean =>
  !!v && v.approved?.version === v.version;

/** Approved by a person, and still the take and recipe that were approved. */
export const isApproved = (sel: Selection | undefined, recipe: string): boolean => !!sel?.approved && sel.recipe === recipe;

/** Lines that need a new generation: no usable take with the current recipe exists. */
export function needsGeneration(state: LineState, recipe: string, takes: readonly TakeMeta[]): boolean {
  if (state === 'ok' || state === 'retake-ready') return false;
  if (state === 'retake') return true;
  return !takes.some((t) => t.recipe === recipe && t.check?.ok !== false);
}
