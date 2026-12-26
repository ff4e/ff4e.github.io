/**
 * DELIBERATE DEVIATION (owner's decision): lines the 1998 game does not have. They mention Undo,
 * which it does not have either, and exist only in the English voice-over, so the English room
 * package carries them whole — audio, English subtitle, Czech subtitle — and they are appended to
 * the package's index in a copy as it arrives. Without that package no such line exists: a room
 * asks `Script.canSay` before queueing one, and with Czech voices plays exactly as in 1998.
 *
 * They are written in tools/voiceover/script/NNN.json (`"added": true`) and packed by `vo pack`.
 */

/** An added line as the English package lists it. Its length is in the package's `lengths`. */
export interface AddedLine {
  /** Its segment in the package's .ffs2. */
  zvuk: number;
  /** Subtitles in FFT form: colour code, ": ", then text in the font's characters. */
  cz: string;
  en: string;
}

/** FFT record layout (src/data/fft.ts): 48-byte records after a 4-byte count. */
const REC_SIZE = 48;
const NAME_MAX = 24;

let toCp1250: Map<string, number> | null = null;
function cp1250Bytes(text: string): number[] {
  toCp1250 ??= new Map([...new TextDecoder('windows-1250').decode(Uint8Array.from({ length: 256 }, (_, i) => i))].map((c, i) => [c, i]));
  return [...text].map((c) => toCp1250!.get(c) ?? 63);
}

/** A copy of an FFT with `added` appended to its records. The records it had are unchanged. */
export function withAddedLines(fftBytes: Uint8Array, added: Readonly<Record<string, AddedLine>>): Uint8Array {
  const lines = Object.entries(added).filter(([name]) => name.length <= NAME_MAX);
  if (lines.length === 0) return fftBytes;
  const count = new DataView(fftBytes.buffer, fftBytes.byteOffset, fftBytes.byteLength).getInt32(0, true);
  const recordsEnd = 4 + count * REC_SIZE;
  const blob = fftBytes.subarray(recordsEnd);
  const records = new Uint8Array(lines.length * REC_SIZE);
  const dv = new DataView(records.buffer);
  const text: number[] = [];
  lines.forEach(([name, line], k) => {
    const base = k * REC_SIZE;
    records[base] = name.length;
    for (let i = 0; i < name.length; i++) records[base + 1 + i] = name.charCodeAt(i);
    for (const [field, raw] of [[26, line.cz], [30, line.en]] as const) {
      const bytes = cp1250Bytes(raw);
      dv.setInt16(base + field, blob.length + text.length, true);
      dv.setInt16(base + field + 2, bytes.length, true);
      text.push(...bytes);
    }
    dv.setInt32(base + 36, line.zvuk, true);
  });
  const out = new Uint8Array(fftBytes.length + records.length + text.length);
  out.set(fftBytes.subarray(0, recordsEnd));
  new DataView(out.buffer).setInt32(0, count + lines.length, true);
  out.set(records, recordsEnd);
  out.set(blob, recordsEnd + records.length);
  out.set(text, recordsEnd + records.length + blob.length);
  return out;
}
