/**
 * ElevenLabs API client: text only. No audio is ever uploaded — the Czech actors gave no
 * consent to cloning, so the pipeline has no code path that could send their voices.
 *
 * The key comes from ELEVENLABS_API_KEY or ~/.config/elevenlabs/api_key (chmod 600) and is
 * never printed or written anywhere.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJson } from './store.js';
import { LEDGER_FILE } from './types.js';

const API = 'https://api.elevenlabs.io';

function apiKey(): string {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  const f = join(homedir(), '.config', 'elevenlabs', 'api_key');
  if (!existsSync(f)) throw new Error('No ElevenLabs key: set ELEVENLABS_API_KEY or write it to ~/.config/elevenlabs/api_key (chmod 600)');
  return readFileSync(f, 'utf8').trim();
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const init: RequestInit = { method, headers: { 'xi-api-key': apiKey(), 'Content-Type': 'application/json' } };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await fetch(API + path, init);
    // The usage endpoint rate-limits quickly, and the API has brief 5xx outages: back off rather than fail
    // a long generate run halfway (a GET is always safe to repeat; a POST only when nothing was charged, i.e. 5xx).
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await sleep(4000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }
}

export interface Subscription { tier: string; character_count: number; character_limit: number; voice_limit: number }
export const subscription = (): Promise<Subscription> => api<Subscription>('GET', '/v1/user/subscription');

export interface AccountVoice { voice_id: string; name: string; category: string }
export async function accountVoices(): Promise<AccountVoice[]> {
  return (await api<{ voices: AccountVoice[] }>('GET', '/v2/voices?page_size=100&voice_type=personal')).voices;
}

export interface DialogueResult {
  audio: Buffer;
  segments: Array<{ start_time_seconds: number; end_time_seconds: number; dialogue_input_index?: number; voice_id: string }>;
  alignment: unknown;
}

export async function dialogue(
  inputs: Array<{ text: string; voice_id: string }>,
  model: string, settings: { stability: number; similarity: number }, seed: number,
): Promise<DialogueResult> {
  const r = await api<{ audio_base64: string; voice_segments: DialogueResult['segments']; alignment: unknown }>(
    'POST', '/v1/text-to-dialogue/with-timestamps?output_format=mp3_44100_128', { inputs, model_id: model, settings, seed });
  return { audio: Buffer.from(r.audio_base64, 'base64'), segments: r.voice_segments, alignment: r.alignment };
}

export interface DesignPreview { generated_voice_id: string; audio_base_64: string }
export async function design(description: string, text: string, model: string, seed: number): Promise<DesignPreview[]> {
  const r = await api<{ previews: DesignPreview[] }>('POST', '/v1/text-to-voice/design?output_format=mp3_44100_128',
    { voice_description: description, text, model_id: model, seed });
  return r.previews;
}

export async function createVoice(name: string, description: string, generatedVoiceId: string): Promise<string> {
  const r = await api<{ voice_id: string }>('POST', '/v1/text-to-voice',
    { voice_name: name, voice_description: description, generated_voice_id: generatedVoiceId });
  return r.voice_id;
}

export const deleteVoice = (id: string): Promise<unknown> => api('DELETE', `/v1/voices/${id}`);

// ---- budget ---------------------------------------------------------------

interface LedgerEntry { at: string; command: string; usedBefore: number; usedAfter: number; charsSent: number }
interface Ledger { creditsPerChar: number; runs: LedgerEntry[] }

/** Credits per character sent (tags included), measured from earlier runs; 0.219 on the pilot's pay-as-you-go account. */
export function creditRate(): number {
  return readJson<Ledger>(LEDGER_FILE, { creditsPerChar: 0.219, runs: [] }).creditsPerChar;
}

/**
 * Spending guard for one command. Before each request it adds the estimate to what this run has
 * already spent and refuses to cross the cap. The account's usage counter lags by many seconds,
 * so "spent" is the larger of that counter's delta and this run's own estimates; the cost
 * recorded in the ledger comes from the per-request history, which is exact.
 */
export class Budget {
  private start = 0;
  private startUnix = 0;
  private chars = 0;
  private estimated = 0;
  private requests = 0;
  constructor(private readonly command: string, private readonly maxCredits: number) {}

  async open(): Promise<void> {
    this.start = (await subscription()).character_count;
    this.startUnix = Math.floor(Date.now() / 1000) - 2;
  }

  async spend<T>(chars: number, fn: () => Promise<T>): Promise<T> {
    const counted = (await subscription()).character_count - this.start;
    const used = Math.max(counted, this.estimated);
    const est = Math.ceil(chars * creditRate());
    if (used + est > this.maxCredits) {
      throw new Error(`budget stop: this run has used ~${used} credits, next request ~${est}, cap ${this.maxCredits} (raise with --max-credits)`);
    }
    const r = await fn();
    this.chars += chars;
    this.estimated += est;
    this.requests++;
    return r;
  }

  /** Exact cost of this run from the request history (speech requests appear there; voice design may not). */
  private async historyCost(): Promise<{ n: number; credits: number }> {
    const h = await api<{ history: Array<{ date_unix: number; character_count_change_from: number; character_count_change_to: number }> }>(
      'GET', '/v1/history?page_size=100');
    const mine = h.history.filter((x) => x.date_unix >= this.startUnix);
    return { n: mine.length, credits: mine.reduce((a, x) => a + x.character_count_change_to - x.character_count_change_from, 0) };
  }

  async close(): Promise<number> {
    if (this.requests === 0) return 0;
    let cost = 0;
    for (let i = 0; i < 6; i++) {
      await sleep(5000);
      const h = await this.historyCost();
      const counted = (await subscription()).character_count - this.start;
      cost = Math.max(h.credits, counted);
      if (h.n >= this.requests || counted >= this.estimated * 0.8) break;
    }
    const L = readJson<Ledger>(LEDGER_FILE, { creditsPerChar: 0.219, runs: [] });
    L.runs.push({ at: new Date().toISOString(), command: this.command, usedBefore: this.start, usedAfter: this.start + cost, charsSent: this.chars });
    const tot = L.runs.reduce((a, r) => ({ c: a.c + r.usedAfter - r.usedBefore, n: a.n + r.charsSent }), { c: 0, n: 0 });
    if (tot.n > 2000) L.creditsPerChar = Math.round((tot.c / tot.n) * 1000) / 1000;
    writeJson(LEDGER_FILE, L);
    return cost;
  }
}
