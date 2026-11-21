import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseFft } from '../src/data/fft.js';
import { englishVoicesRequested, withVoiceLengths } from '../src/audio/voiceLanguage.js';

describe('temporary English voice switch', () => {
  it('is on only for ?voice=en', () => {
    expect(englishVoicesRequested('?voice=en')).toBe(true);
    expect(englishVoicesRequested('?touch=on&voice=en')).toBe(true);
    expect(englishVoicesRequested('')).toBe(false);
    expect(englishVoicesRequested('?voice=cz')).toBe(false);
  });

  it('patches the English lengths into a copy of the FFT and nothing else', () => {
    const fft = new Uint8Array(readFileSync('public/data/Title/001.fft'));
    const before = parseFft(fft);
    const patched = parseFft(withVoiceLengths(fft, { '1st-m-cotobylo': 12345, 'not-a-line': 7 }));
    const changed = patched.filter((e, i) => e.delka !== before[i]!.delka);
    expect(changed.map((e) => [e.name, e.delka])).toEqual([['1st-m-cotobylo', 12345]]);
    expect(patched.map((e) => [e.name, e.zvuk, e.en.text])).toEqual(before.map((e) => [e.name, e.zvuk, e.en.text]));
    expect(parseFft(fft)).toEqual(before); // the original bytes are untouched
  });
});
