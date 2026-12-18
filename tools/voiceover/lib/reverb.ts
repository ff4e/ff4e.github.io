/**
 * The Czech recordings carry the sound of a cave-like room; the game adds no effect at playback
 * (there is no reverb anywhere in src/). The English is generated dry, so `vo build` convolves it
 * with a synthetic impulse response and ends each file the way the Czech files end.
 *
 * Measured on room 001: after the last syllable the Czech falls 20 dB in ~520 ms, the dry
 * English in ~170 ms; RT60 1.5 s at wet 0.4 brings the English to ~545 ms. The Czech files keep
 * ~0.95 s of tail and stop at ~-40 dB — ending later would stretch every in-game pause, because
 * the game waits for a line's sound to finish before the scripted delay starts.
 */
import { pitchShift, speechLevel, type Pcm } from './audio.js';
import type { Cast, PostSpec, RoomScript } from './types.js';

/** The post-processing of one speaker in one room: the cast default, the voice's own, the room's, then the line's. */
export function postFor(cast: Cast, script: RoomScript, speaker: string, line?: string): PostSpec {
  const post = { ...cast.post, ...cast.voices[speaker]?.post, ...script.post?.[speaker], ...(line ? script.lines[line]?.post : undefined) };
  const own = line ? script.lines[line]?.gainDb : undefined;
  return own ? { ...post, gainDb: (post.gainDb ?? 0) + own } : post;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Decaying noise that darkens as it decays, an 18 ms pre-delay and four early reflections off rock walls. */
export function impulseResponse(rt60: number, rate: number, seed = 7): Float64Array {
  const rnd = mulberry32(seed);
  const n = Math.round(rate * rt60 * 1.2);
  const noise = new Float64Array(n);
  for (let i = 0; i < n; i += 2) {
    const r = Math.sqrt(-2 * Math.log(rnd() + 1e-12));
    const th = 2 * Math.PI * rnd();
    noise[i] = r * Math.cos(th);
    if (i + 1 < n) noise[i + 1] = r * Math.sin(th);
  }
  const ir = new Float64Array(n);
  const pre = Math.round(0.018 * rate);
  for (let i = pre; i < n; i++) {
    const j = i - pre;
    const t = j / rate;
    let lp = 0;
    for (let k = -4; k < 4; k++) lp += noise[Math.min(n - 1, Math.max(0, j + k))]!;
    const w = Math.min(1, t / (rt60 * 0.5));
    ir[i] = ((1 - w) * noise[j]! + w * (lp / 8) * 2) * Math.exp((-6.91 * t) / rt60);
  }
  for (const [d, g] of [[0.011, 0.5], [0.023, -0.35], [0.037, 0.3], [0.052, 0.2]] as const) ir[Math.round(d * rate)]! += g;
  let e = 0;
  for (const v of ir) e += v * v;
  const s = 1 / Math.sqrt(e);
  for (let i = 0; i < n; i++) ir[i]! *= s;
  return ir;
}

function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]!; re[i] = re[j]!; re[j] = t;
      t = im[i]!; im[i] = im[j]!; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const cosT = new Float64Array(half), sinT = new Float64Array(half);
    for (let k = 0; k < half; k++) { cosT[k] = Math.cos(ang * k); sinT[k] = Math.sin(ang * k); }
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const cr = cosT[k]!, ci = sinT[k]!;
        const xr = re[b]! * cr - im[b]! * ci;
        const xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] = re[i]! / n; im[i] = im[i]! / n; }
}

export function convolve(x: Float32Array, h: Float64Array): Float64Array {
  const len = x.length + h.length - 1;
  let n = 1;
  while (n < len) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(x);
  br.set(h);
  fft(ar, ai, false);
  fft(br, bi, false);
  for (let i = 0; i < n; i++) {
    const r = ar[i]! * br[i]! - ai[i]! * bi[i]!;
    ai[i] = ar[i]! * bi[i]! + ai[i]! * br[i]!;
    ar[i] = r;
  }
  fft(ar, ai, true);
  return ar.subarray(0, len);
}

/** RBJ biquad, high- or low-pass, Q 0.707 (no resonance). */
function biquad(x: Float32Array, rate: number, hz: number, kind: 'hp' | 'lp'): Float32Array {
  const w = (2 * Math.PI * Math.min(hz, rate * 0.45)) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2);
  const b0 = kind === 'lp' ? (1 - c) / 2 : (1 + c) / 2, b1 = kind === 'lp' ? 1 - c : -(1 + c), a0 = 1 + al;
  const [B0, B1, B2, A1, A2] = [b0 / a0, b1 / a0, b0 / a0, (-2 * c) / a0, (1 - al) / a0];
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = B0 * x[i]! + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2;
    x2 = x1; x1 = x[i]!; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** The voice band-limited (highpassHz/lowpassHz), plus its echo and the echo's repeats, lengthened to let them fade. */
function withEcho(input: Float32Array, post: PostSpec, rate: number): Float32Array {
  let x = input;
  if (post.robotHz && post.robotMix) {
    const m = Math.min(1, post.robotMix), w = (2 * Math.PI * post.robotHz) / rate;
    x = x.map((v, i) => v * (1 - m + m * Math.sin(w * i)));
  }
  if (post.highpassHz) x = biquad(x, rate, post.highpassHz, 'hp');
  if (post.lowpassHz) x = biquad(x, rate, post.lowpassHz, 'lp');
  if (!post.echoMs || !post.echoGain) return x;
  const d = Math.max(1, Math.round((post.echoMs / 1000) * rate));
  const fb = Math.min(0.9, Math.max(0, post.echoFeedback ?? 0));
  // Repeats until they fall under -60 dB (at most 20).
  const repeats = fb > 0 ? Math.min(20, Math.max(1, Math.ceil(Math.log(0.001 / post.echoGain) / Math.log(fb)) + 1)) : 1;
  const y = new Float32Array(x.length + d * repeats);
  y.set(x);
  // The echo line: e[n] = gain * x[n-d] + feedback * e[n-d], through a one-pole low-pass, so repeats darken.
  const e = new Float32Array(y.length);
  const a = post.echoToneHz ? Math.exp((-2 * Math.PI * post.echoToneHz) / rate) : 0;
  let lp = 0;
  for (let n = d; n < y.length; n++) {
    const v = post.echoGain * (n - d < x.length ? x[n - d]! : 0) + fb * e[n - d]!;
    lp = a ? (1 - a) * v + a * lp : v;
    e[n] = lp;
    y[n]! += lp;
  }
  return y;
}

/** Dry + wet reverb, then end the file like the Czech ones (`endTrimDb` under the peak, short fade). */
export function applyPost(input: Pcm, post: PostSpec): Pcm {
  const pcm = post.pitchSemitones ? pitchShift(input, post.pitchSemitones) : input;
  const dry = withEcho(pcm.data, post, pcm.rate);
  const wet = convolve(dry, impulseResponse(post.rt60, pcm.rate));
  const out = new Float64Array(wet.length);
  for (let i = 0; i < wet.length; i++) out[i] = (dry[i] ?? 0) + post.wet * wet[i]!;
  if (post.matchDb !== undefined || post.gainDb) {
    // To the Czech line's loudness (at most +15 / -10 dB); a soft knee above 0.8 keeps a boosted peak under 0.97.
    const match = post.matchDb === undefined ? 0 : Math.min(15, Math.max(-10, post.matchDb - speechLevel(out, pcm.rate)));
    const gain = 10 ** ((match + (post.gainDb ?? 0)) / 20);
    for (let i = 0; i < out.length; i++) {
      const v = out[i]! * gain, a = Math.abs(v);
      out[i] = a <= 0.8 ? v : Math.sign(v) * (0.8 + 0.17 * Math.tanh((a - 0.8) / 0.17));
    }
  }
  const fr = Math.round(0.01 * pcm.rate);
  let peak = 0;
  const rms = new Float64Array(Math.ceil(out.length / fr));
  for (let f = 0; f < rms.length; f++) {
    let s = 0;
    for (let i = f * fr; i < Math.min(out.length, (f + 1) * fr); i++) s += out[i]! ** 2;
    rms[f] = Math.sqrt(s / fr);
    peak = Math.max(peak, rms[f]!);
  }
  let last = rms.length - 1;
  while (last > 0 && rms[last]! < peak * 10 ** (-post.endTrimDb / 20)) last--;
  const fade = Math.round((post.fadeMs / 1000) * pcm.rate);
  const end = Math.min(out.length, (last + 1) * fr + fade);
  const res = new Float32Array(end);
  let max = 0;
  for (let i = 0; i < end; i++) max = Math.max(max, Math.abs(out[i]!));
  const g = max > 0.97 ? 0.97 / max : 1;
  for (let i = 0; i < end; i++) res[i] = out[i]! * g * (i >= end - fade ? (end - i) / fade : 1);
  return { data: res, rate: pcm.rate };
}
