/**
 * Where a vector subtitle breaks into rows, measured in the face it is drawn in.
 *
 * The original wraps against its own bitmap font (NovyTitulek, URoom.pas:592), and the
 * faithful tiers keep those breaks. The `ai` tier draws a narrower face at 75% of the size,
 * so the same breaks left a third of the room's width unused and made long lines taller
 * than they had to be. Phones reflow as well, around their corner buttons.
 *
 * Pure and import-free: the browser, the phone layout and the native host each bring their
 * own measurement.
 */

/** The widths of a message's words, and of the space between two of them. */
export interface WordWidths {
  readonly words: readonly number[];
  readonly space: number;
}

/**
 * The index of the word that starts each row: the fewest rows that fit, and among those the
 * most even, so no message ends in a single stranded word it could have avoided.
 *
 * `widthAt(i)` is the room for the i-th row counted from the BOTTOM, because that is the
 * edge captions are anchored to: how many rows are narrowed is known before how many rows
 * there are. Null when some word cannot fit any row it could land in.
 */
export function rowStarts({ words, space }: WordWidths, widthAt: (fromBottom: number) => number): number[] | null {
  const n = words.length;
  if (n === 0) return [];
  // Built from the last word up. `cost[i]` is the evenest way to set words i.. in the rows
  // so far, and `ends[r][i]` where the top one of those rows stops.
  let cost: number[] = new Array<number>(n + 1).fill(Infinity);
  cost[n] = 0;
  const ends: number[][] = [];
  for (let row = 0; row < n; row++) {
    const width = widthAt(row);
    const next = new Array<number>(n + 1).fill(Infinity);
    const end = new Array<number>(n + 1).fill(-1);
    for (let i = 0; i < n; i++) {
      let used = -space;
      for (let j = i + 1; j <= n; j++) {
        used += space + words[j - 1]!;
        if (used > width) break;
        const c = cost[j]! + ((width - used) / width) ** 2;
        if (c < next[i]!) {
          next[i] = c;
          end[i] = j;
        }
      }
    }
    ends.push(end);
    cost = next;
    if (cost[0]! < Infinity) {
      const starts: number[] = [];
      for (let r = row, i = 0; r >= 0; r--) {
        starts.push(i);
        i = ends[r]![i]!;
      }
      return starts;
    }
  }
  return null;
}

/** `rowStarts` for rows of one width, where a word wider than the row gets a row to itself. */
export function evenRowStarts(widths: WordWidths, width: number): number[] {
  return rowStarts({ words: widths.words.map((w) => Math.min(w, width)), space: widths.space }, () => width)!;
}

/** `text` as the rows it is drawn in, `width` wide. */
export function wrapEvenly(text: string, measure: (words: readonly string[]) => WordWidths, width: number): string[] {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return [text];
  const starts = evenRowStarts(measure(words), width);
  return starts.map((from, r) => words.slice(from, starts[r + 1]).join(' '));
}
