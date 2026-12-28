/**
 * Where a vector subtitle breaks into rows, measured in the face it is drawn in.
 *
 * The original wraps against its own bitmap font (NovyTitulek, URoom.pas:592), and `classic`
 * keeps those breaks. The vector tiers draw another face, `ai` at 75% of the size: the same
 * breaks put lines on two rows that fit on one, and left a third of the room's width unused.
 * Phones reflow as well, around their corner buttons.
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
 * most even, so no message ends in a single stranded word it could have avoided. A word wider
 * than the row gets a row to itself.
 */
export function evenRowStarts({ words: measured, space }: WordWidths, rowWidth: number): number[] {
  const width = Math.max(1, rowWidth); // a box not laid out yet: a word a row, not a division by zero
  const words = measured.map((w) => Math.min(w, width));
  const n = words.length;
  // Built from the last word up. `cost[i]` is the evenest way to set words i.. in the rows
  // so far, and `ends[r][i]` where the top one of those rows stops.
  let cost: number[] = new Array<number>(n + 1).fill(Infinity);
  cost[n] = 0;
  const ends: number[][] = [];
  for (let rows = 0; rows < n && cost[0]! === Infinity; rows++) {
    const next = new Array<number>(n + 1).fill(Infinity);
    const end = new Array<number>(n + 1).fill(-1);
    for (let i = 0; i < n; i++) {
      // Starts at the word itself, which fits by now: a sum could round to just past the row,
      // and a word that fits nowhere would leave no way to set the text.
      let used = words[i]!;
      for (let j = i + 1; j <= n && used <= width; j++) {
        const c = cost[j]! + ((width - used) / width) ** 2;
        if (c < next[i]!) {
          next[i] = c;
          end[i] = j;
        }
        used += space + (words[j] ?? 0);
      }
    }
    ends.push(end);
    cost = next;
  }
  const starts: number[] = [];
  for (let r = ends.length - 1, i = 0; r >= 0; r--) {
    starts.push(i);
    i = ends[r]![i]!;
  }
  return starts;
}

/**
 * Text flowed into a box whose lowest part is narrower: `full` wide rows, over at most
 * `maxNarrow` rows `narrow` wide.
 *
 * Every row takes the words that fit, as text flows around a float, and the wide part is only
 * as high as it has to be. `narrowRows` is how many of the narrow rows the text came to use.
 * None, when a word is too wide for them: then every row is a wide one.
 */
export function shapedRowStarts(
  { words, space }: WordWidths, full: number, narrow: number, maxNarrow: number,
): { starts: number[]; narrowRows: number } {
  const flow = (wideRows: number): { starts: number[]; narrowRows: number } | null => {
    const starts = [0];
    const width = (): number => (starts.length <= wideRows ? full : narrow);
    let used = words[0]!;
    for (let i = 1; i <= words.length; i++) {
      if (used > width() && width() === narrow) return null;
      if (i === words.length) break;
      if (used + space + words[i]! <= width()) used += space + words[i]!;
      else {
        starts.push(i);
        used = words[i]!;
      }
    }
    // Not a lone last word, if the one before it can come along.
    const last = starts[starts.length - 1]!;
    if (last === words.length - 1 && last - (starts[starts.length - 2] ?? last) > 2 &&
      words[last - 1]! + space + words[last]! <= width()) starts[starts.length - 1] = last - 1;
    return { starts, narrowRows: Math.max(0, starts.length - wideRows) };
  };
  for (let wideRows = 0; wideRows < words.length; wideRows++) {
    const flowed = flow(wideRows);
    if (flowed && flowed.narrowRows <= maxNarrow) return flowed;
  }
  return flow(words.length)!;
}

/** `text` as the rows it is drawn in, `width` wide. */
export function wrapEvenly(text: string, measure: (words: readonly string[]) => WordWidths, width: number): string[] {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return [text];
  const starts = evenRowStarts(measure(words), width);
  return starts.map((from, r) => words.slice(from, starts[r + 1]).join(' '));
}
