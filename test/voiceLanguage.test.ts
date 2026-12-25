import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseFft } from '../src/data/fft.js';
import { fetchEnglishVoices, setVoiceLanguage, withVoiceLengths } from '../src/audio/voiceLanguage.js';
import { withSubtitles } from '../src/data/reviewedEnglish.js';
import { boostVoices, VOICE_BOOST_DB } from '../src/audio/voiceBoost.js';

describe('English voice packages', () => {
  it('patches the English lengths into a copy of the FFT and nothing else', () => {
    const fft = new Uint8Array(readFileSync('public/data/Title/001.fft'));
    const before = parseFft(fft);
    const patched = parseFft(withVoiceLengths(fft, { '1st-m-cotobylo': 12345, 'not-a-line': 7 }));
    const changed = patched.filter((e, i) => e.delka !== before[i]!.delka);
    expect(changed.map((e) => [e.name, e.delka])).toEqual([['1st-m-cotobylo', 12345]]);
    expect(patched.map((e) => [e.name, e.zvuk, e.en.text])).toEqual(before.map((e) => [e.name, e.zvuk, e.en.text]));
    expect(parseFft(fft)).toEqual(before); // the original bytes are untouched
  });

  it('swaps the English subtitle of named lines, keeping their colour, the 1998 lead-in and everything else', () => {
    const fft = new Uint8Array(readFileSync('public/data/Title/001.fft'));
    const before = parseFft(fft);
    const patched = parseFft(withSubtitles(fft, { '1st-m-cotobylo': 'What was `that`"', 'not-a-line': 'x' }));
    const changed = patched.filter((e, i) => e.en.text !== before[i]!.en.text);
    expect(changed.map((e) => [e.name, e.en.raw])).toEqual([['1st-m-cotobylo', 'M: What was `that`"']]); // the 1998 lead-in kept
    expect(changed[0]!.en.color).toBe(before.find((e) => e.name === '1st-m-cotobylo')!.en.color);
    expect(patched.map((e) => [e.name, e.cz.text, e.delka])).toEqual(before.map((e) => [e.name, e.cz.text, e.delka]));
  });
});

describe('quiet 1998 lines', () => {
  it('raises a listed line with a soft knee, and leaves the rest alone', () => {
    const quiet = new Float32Array([0.1, -0.1, 0.9]), other = new Float32Array([0.1]);
    const buf = (d: Float32Array) => ({ numberOfChannels: 1, getChannelData: () => d });
    boostVoices(new Map([['dr1-x-erik', buf(quiet)], ['1st-m-cotobylo', buf(other)]]));
    expect(quiet[0]).toBeCloseTo(0.1 * 10 ** (VOICE_BOOST_DB['dr1-x-erik']! / 20));
    expect(quiet[2]).toBeLessThan(0.97);
    expect(other[0]).toBeCloseTo(0.1);
  });

  it('leaves a line alone while an English package voices it (its level is set in tools/voiceover)', async () => {
    const files: Record<string, Response> = {
      '/data/Sound/en/017.ffs2': new Response(new TextEncoder().encode('FFS2....')),
      '/data/Sound/en/017.json': new Response('{"lengths":{"dr1-x-erik":100}}', { headers: { 'content-type': 'application/json' } }),
    };
    vi.stubGlobal('fetch', async (url: string) => files[url] ?? new Response('', { status: 404 }));
    setVoiceLanguage('en');
    try {
      expect(await fetchEnglishVoices('017')).not.toBeNull();
      const d = new Float32Array([0.1]);
      boostVoices(new Map([['dr1-x-erik', { numberOfChannels: 1, getChannelData: () => d }]]));
      expect(d[0]).toBeCloseTo(0.1);
      // Switched back to Czech, the room's Czech line is decoded again and needs its boost.
      setVoiceLanguage('cz');
      const cz = new Float32Array([0.1]);
      boostVoices(new Map([['dr1-x-erik', { numberOfChannels: 1, getChannelData: () => cz }]]));
      expect(cz[0]).toBeCloseTo(0.1 * 10 ** (VOICE_BOOST_DB['dr1-x-erik']! / 20));
    } finally {
      setVoiceLanguage('cz');
      vi.unstubAllGlobals();
    }
  });
});
