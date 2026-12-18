/**
 * DELIBERATE DEVIATION (owner's request): a few 1998 lines were recorded too quietly to follow
 * over the room. Each listed line is raised by its dB when its package is decoded, with a soft
 * knee above 0.8 so the boosted peaks round off instead of clipping. The same table serves the
 * Czech and the English voices (the English is matched to the Czech loudness, tools/voiceover).
 *
 *   dr1-x-erik  the dragon head in room 17: -24.7 dB against a -17.3 dB median line.
 */
export const VOICE_BOOST_DB: Readonly<Record<string, number>> = { 'dr1-x-erik': 6 };

interface Samples { readonly numberOfChannels: number; getChannelData(channel: number): Float32Array }

/** Raise the listed lines among freshly decoded buffers, in place. */
export function boostVoices(buffers: ReadonlyMap<string, Samples>): void {
  for (const [name, db] of Object.entries(VOICE_BOOST_DB)) {
    const b = buffers.get(name);
    if (!b) continue;
    const g = 10 ** (db / 20);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < d.length; i++) {
        const v = d[i]! * g, a = Math.abs(v);
        d[i] = a <= 0.8 ? v : Math.sign(v) * (0.8 + 0.17 * Math.tanh((a - 0.8) / 0.17));
      }
    }
  }
}
