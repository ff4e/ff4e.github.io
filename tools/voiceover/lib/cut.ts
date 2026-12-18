/**
 * Cutting a Text-to-Dialogue scene into per-line clips.
 *
 * The service reports where each speaker starts and ends, but those times drift late in long
 * scenes — by ~1.9 s at the end of the pilot's 38 s tutorial scene. So a reported boundary is
 * only a hint: the cut moves to the real pause nearest to it. Where the acting leaves no pause
 * (the small fish cutting the big one off with "Oh, stop it!"), local Whisper word timings
 * place the cut right after the previous line's last word, which keeps a sigh that opens the
 * next line with the next line.
 */
export type Run = [number, number];
export interface Word { a: number; e: number; w: string }

/** Centre of the best pause near the reported boundary `b`, or null if there is none. */
export function pauseCut(b: number, runs: readonly Run[]): number | null {
  const cand = runs
    .filter(([s, e]) => e > b - 1.0 && s < b + 2.0 && e - s >= 0.06)
    .map(([s, e]) => ({ len: e - s, mid: (s + e) / 2 }));
  if (!cand.length) return null;
  const longest = Math.max(...cand.map((c) => c.len));
  // Among the long pauses (>= 60 % of the longest), the one closest to the reported time.
  const best = cand.filter((c) => c.len >= 0.6 * longest).sort((x, y) => Math.abs(x.mid - b) - Math.abs(y.mid - b))[0]!;
  return best.mid;
}

/** Just after the first occurrence of `lastWord` ending after b - 1 s. */
export function wordCut(b: number, lastWord: string, words: readonly Word[], runs: readonly Run[] = []): number | null {
  for (let k = 0; k < words.length; k++) {
    const w = words[k]!;
    if (w.e >= b - 1.0 && w.w === lastWord) {
      // whisper.cpp ends a segment's last word on a whole second, often before the word really ends
      // (room 1's "...or" at 33.00, said until 33.50): then the real pause just after is the cut.
      const r = Math.abs(w.e - Math.round(w.e)) < 0.005 && runs.find(([s]) => s >= w.e && s <= w.e + 0.7);
      if (r) return (r[0] + r[1]) / 2;
      const next = words[k + 1]?.a ?? w.e + 0.1;
      return w.e + Math.min(0.05, Math.max(0, next - w.e) / 2);
    }
  }
  return null;
}

/**
 * Cut points between consecutive lines. A pause more than 0.8 s from the reported time is
 * suspicious (the pause belongs to a different boundary), so word timings decide instead.
 */
export function boundaries(reported: readonly number[], runs: readonly Run[], lastWords: readonly string[],
  getWords: () => readonly Word[]): Array<{ at: number; how: 'pause' | 'words' | 'reported' }> {
  return reported.map((b, k) => {
    const p = pauseCut(b, runs);
    if (p !== null && Math.abs(p - b) <= 0.8) return { at: p, how: 'pause' as const };
    const w = wordCut(b, lastWords[k]!, getWords(), runs);
    if (w !== null) return { at: w, how: 'words' as const };
    return p !== null ? { at: p, how: 'pause' as const } : { at: b, how: 'reported' as const };
  });
}
