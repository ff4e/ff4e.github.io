/**
 * The reviewed English: tools/subtitle-review/english.json holds the owner's decision on every
 * 1998 English subtitle line (kept, or rewritten where the translation hurt). The voice-over
 * speaks that text, not the 1998 one: `vo init` takes it for new rooms and `vo english` brings
 * already scripted rooms up to date.
 *
 * The file stores text as displayed (’ and …); scripts store the ASCII forms `vo init` always
 * wrote (' and ...), so a sync never changes a line just for its apostrophes.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_DIR, roomId } from './types.js';

export const ENGLISH_PATH = join(REPO_DIR, 'tools', 'subtitle-review', 'english.json');

interface EnglishEntry { en: string; en1998: string }

let cache: Record<string, EnglishEntry> | null | undefined;

/** The script form of a displayed subtitle text. */
export const scriptText = (display: string): string => display.replace(/\u2019/g, "'").replace(/\u2026/g, '...').trim();

/** The reviewed English of one line in script form, or undefined when there is no review file or no entry. */
export function reviewedEnglish(room: number, sound: string): string | undefined {
  if (cache === undefined) cache = existsSync(ENGLISH_PATH) ? JSON.parse(readFileSync(ENGLISH_PATH, 'utf8')) as Record<string, EnglishEntry> : null;
  const e = cache?.[`${roomId(room)}/${sound}`];
  return e ? scriptText(e.en) : undefined;
}

/**
 * The tagged text for a new wording, when that can be done mechanically: the line is only
 * leading tags followed by exactly the old text. Tags inside the line, CAPS emphasis or a
 * spelled-out workaround tie the tags to the old words, so those return undefined and are
 * rewritten by hand.
 */
export function retag(tagged: string, oldText: string, newText: string): string | undefined {
  const m = /^((?:\[[^\]]*\]\s*)*)(.*)$/s.exec(tagged.trim())!;
  const body = m[2]!.trim();
  if (body !== oldText.trim() || body.includes('[')) return undefined;
  return `${m[1]}${newText}`;
}
