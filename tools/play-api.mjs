/**
 * Google Play Developer API, for the Play release lane (`release-play.mjs`): the counterpart of
 * `asc-api.mjs`.
 *
 * ── Where the credentials come from ─────────────────────────────────────────
 * Environment or home, never the repo. A service account's JSON key (Google Cloud console →
 * service account → Keys → Add key → JSON), invited in Play Console (Users and permissions) with
 * permission to release the app: `PLAY_SERVICE_ACCOUNT_JSON`, else
 * `~/.config/ff4e/play-service-account.json`. Only `--upload` reads it.
 *
 * ── The tracks ──────────────────────────────────────────────────────────────
 * The app is two bundles on two of Play's tracks (android/app/build.gradle): `mobile` on the
 * mobile track, `tv` on the dedicated Android TV track, whose ids carry a `tv:` prefix
 * (developers.google.com/android-publisher/tracks). Internal testing is `qa` (`tv:qa`); the
 * default closed test is `alpha`; a closed test of another name is that name.
 *
 * No dependencies: the token is an RS256 JWT, signed with node's crypto, exchanged at Google's
 * OAuth endpoint for an access token.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { openAsBlob, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const PACKAGE = 'io.github.ff4e.fishfillets4ever';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
const UPLOAD = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`;
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

/** The TV bundle's version code is the phone bundle's plus this (android/app/build.gradle). */
export const TV_VERSION_OFFSET = 1_000_000;

/** The service account key's path, made absolute. */
export function serviceAccountPath(env = process.env, home = homedir()) {
  return resolve(env.PLAY_SERVICE_ACCOUNT_JSON?.trim() || join(home, '.config', 'ff4e', 'play-service-account.json'));
}

/**
 * The Play track id of `track` for a bundle (`tv` true: the Android TV track): `internal` is
 * `qa`, `closed` the default closed test `alpha`, anything else a named closed test.
 */
export function trackId(track, tv) {
  const name = track === 'internal' ? 'qa' : track === 'closed' ? 'alpha' : track;
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`not a track name: ${track}`);
  return tv ? `tv:${name}` : name;
}

/**
 * The next phone version code, given every version code Play has seen for the app: one past the
 * highest build number either bundle used (a TV code is its build number plus the offset — a
 * `--only tv` release moves the TV's on alone, and the next build must clear both). 1 for an app
 * with none.
 */
export function nextVersionCode(codes) {
  return Math.max(0, ...codes.map((c) => (c >= TV_VERSION_OFFSET ? c - TV_VERSION_OFFSET : c))) + 1;
}

/**
 * Google Play's size caps on an app bundle's modules, compressed (Play Console help, "Optimize
 * your app's size and stay within Google Play app size limits"): the base module 200 MB, an
 * asset pack 1.5 GB (this app's only other modules: android/gameassets), all of them 4 GB.
 */
export const PLAY_LIMITS = { base: 200 * 2 ** 20, pack: 1536 * 2 ** 20, total: 4096 * 2 ** 20 };

/**
 * Each module's compressed bytes in an app bundle, from `zipinfo -l` of it: a bundle's entries
 * are `<module>/...`; its own files (BundleConfig.pb, META-INF/, BUNDLE-METADATA/: symbols Play keeps, never
 * serves) belong to none. Entries are
 * deflated much as the APKs Play serves from them are, so this is a close stand-in for the
 * download size Play checks — the real figure is Play Console's, after upload.
 */
export function moduleSizes(zipinfo) {
  const sizes = {};
  for (const line of zipinfo.split('\n')) {
    const m = /^[-dl]\S*\s+\S+\s+\S+\s+\d+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(\S[^/]*)\/(.*)$/.exec(line);
    if (!m || m[2] === 'META-INF' || m[2] === 'BUNDLE-METADATA' || !m[3]) continue;
    sizes[m[2]] = (sizes[m[2]] ?? 0) + Number(m[1]);
  }
  return sizes;
}

/** What is over Play's caps in `sizes` (moduleSizes): a message each, none when it fits. */
export function sizeProblems(sizes) {
  const mb = (n) => `${(n / 2 ** 20).toFixed(0)} MB`;
  const out = [];
  for (const [mod, n] of Object.entries(sizes)) {
    const cap = mod === 'base' ? PLAY_LIMITS.base : PLAY_LIMITS.pack;
    if (n > cap) out.push(`module ${mod} is ${mb(n)} compressed, over Play's ${mb(cap)}`);
  }
  const total = Object.values(sizes).reduce((a, n) => a + n, 0);
  if (total > PLAY_LIMITS.total) out.push(`the modules total ${mb(total)}, over Play's ${mb(PLAY_LIMITS.total)}`);
  return out;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** An access token for the API, from the service account key at `path`. */
export async function playToken(path, now = Math.floor(Date.now() / 1000)) {
  const key = JSON.parse(readFileSync(path, 'utf8'));
  if (!key.client_email || !key.private_key) throw new Error(`${path} is not a service account key (no client_email / private_key)`);
  const tokenUri = key.token_uri || 'https://oauth2.googleapis.com/token';
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 }));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), createPrivateKey(key.private_key));
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${body}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`Google OAuth ${res.status}: ${(await res.text()).slice(0, 400)}`);
  return (await res.json()).access_token;
}

async function call(token, method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 600);
    throw Object.assign(new Error(`Google Play ${res.status} for ${method} ${url.replace(API, '')}: ${detail}`), { status: res.status, detail });
  }
  return res.status === 204 ? null : res.json();
}

/** A new edit (Play's transaction: nothing is live until `commitEdit`). */
export const openEdit = async (token) => (await call(token, 'POST', `${API}/edits`, {})).id;

export const deleteEdit = (token, edit) => call(token, 'DELETE', `${API}/edits/${edit}`).catch(() => undefined);

/** Every version code of every bundle uploaded for the app, on any track. */
export async function bundleVersionCodes(token, edit) {
  const { bundles = [] } = await call(token, 'GET', `${API}/edits/${edit}/bundles`);
  return bundles.map((b) => Number(b.versionCode));
}

/**
 * Upload the bundle at `path` into the edit (a resumable upload: one session, one PUT of the
 * whole file, streamed from disk). Returns its version code as Play read it.
 */
export async function uploadBundle(token, edit, path) {
  const start = await fetch(`${UPLOAD}/edits/${edit}/bundles?uploadType=resumable`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Upload-Content-Type': 'application/octet-stream' },
  });
  const session = start.headers.get('location');
  if (!start.ok || !session) throw new Error(`Google Play ${start.status}: no upload session: ${(await start.text()).slice(0, 400)}`);
  const res = await fetch(session, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: await openAsBlob(path) });
  if (!res.ok) throw new Error(`Google Play ${res.status} uploading ${path}: ${(await res.text()).slice(0, 600)}`);
  return Number((await res.json()).versionCode);
}

/** Put `versionCode` on `track` as its one release (`status`: completed, or draft). */
export const setTrack = (token, edit, track, versionCode, name, status) =>
  call(token, 'PUT', `${API}/edits/${edit}/tracks/${track}`, {
    track,
    releases: [{ name, versionCodes: [String(versionCode)], status }],
  });

export const commitEdit = (token, edit) => call(token, 'POST', `${API}/edits/${edit}:commit`);
