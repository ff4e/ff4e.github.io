/**
 * The App Store Connect API key, for the two TestFlight lanes (`testflight-lib.mjs`).
 *
 * ── Why a key, not Xcode's account ──────────────────────────────────────────
 * An export signs with automatic signing and `-allowProvisioningUpdates`, which reaches the
 * developer account. Through Xcode's signed-in account that session keeps expiring, and the
 * export then fails with "Failed to Use Accounts" — several tvOS uploads did. An API key
 * does not expire: `xcodebuild` takes it as `-authenticationKeyPath/-authenticationKeyID/
 * -authenticationKeyIssuerID`, and the same key reads App Store Connect's builds, which is how
 * a lane learns the last uploaded build number before it archives.
 *
 * ── Where the key comes from ────────────────────────────────────────────────
 * Environment only, never the repo: `ASC_KEY_ID` and `ASC_ISSUER_ID` (App Store Connect →
 * Users and Access → Integrations → App Store Connect API), and the `.p8` at `ASC_KEY_PATH`,
 * else `~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8` — where Apple's own tools
 * look for it. Neither set: the lanes fall back to Xcode's account.
 *
 * No dependencies: the JWT is ES256, signed with node's crypto.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const API = 'https://api.appstoreconnect.apple.com';

/**
 * The API key from `env`, or `null` when neither id is set. Throws when only one is: a lane
 * half-configured for the key must not quietly fall back to the account it is meant to replace.
 * The key path is made absolute here: the build-number check reads it from this process's
 * directory, while the iOS lane's `xcodebuild` runs in `ios/App`.
 */
export function resolveAscAuth(env = process.env, home = homedir()) {
  const keyID = env.ASC_KEY_ID?.trim();
  const issuerID = env.ASC_ISSUER_ID?.trim();
  if (!keyID && !issuerID) return null;
  if (!keyID || !issuerID) throw new Error(`ASC_KEY_ID and ASC_ISSUER_ID go together: only ${keyID ? 'ASC_KEY_ID' : 'ASC_ISSUER_ID'} is set.`);
  const keyPath = resolve(env.ASC_KEY_PATH?.trim() || join(home, '.appstoreconnect', 'private_keys', `AuthKey_${keyID}.p8`));
  return { keyID, issuerID, keyPath };
}

/** `xcodebuild`'s arguments for the key (with `-allowProvisioningUpdates`); none without one. */
export const xcodeAuthArgs = (auth) =>
  auth
    ? ['-authenticationKeyPath', auth.keyPath, '-authenticationKeyID', auth.keyID, '-authenticationKeyIssuerID', auth.issuerID]
    : [];

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** A token for the API: ES256, 20 minutes (Apple's maximum), audience `appstoreconnect-v1`. */
export function ascJwt(auth, keyPem = readFileSync(auth.keyPath, 'utf8'), now = Math.floor(Date.now() / 1000)) {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: auth.keyID, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: auth.issuerID, iat: now, exp: now + 20 * 60, aud: 'appstoreconnect-v1' }));
  // A JWS signature is r‖s, not the DER node signs by default.
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(keyPem), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(sig)}`;
}

async function ascGet(token, url) {
  const res = await fetch(url.startsWith('http') ? url : API + url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 400);
    throw Object.assign(new Error(`App Store Connect ${res.status} for ${url}: ${detail}`), { status: res.status });
  }
  return res.json();
}

/** A build's number as a lane compares it: the integer part (`30` for `30.1`), or `null`. */
export function buildNumberOf(version) {
  const m = /^\s*(\d+)/.exec(String(version ?? ''));
  return m ? Number(m[1]) : null;
}

/**
 * The highest build number (CFBundleVersion) uploaded for `bundleId` on `platform` (`IOS`,
 * `TV_OS`), any version, expired and failed builds included — App Store Connect refuses a
 * number it has seen. 0 when the platform has none yet.
 */
export async function latestBuildNumber(auth, bundleId, platform) {
  const token = ascJwt(auth);
  const apps = await ascGet(token, `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&fields[apps]=bundleId`);
  const app = apps.data?.find((a) => a.attributes?.bundleId === bundleId);
  if (!app) throw new Error(`App Store Connect has no app with bundle id ${bundleId} visible to this key.`);
  let url = `/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.platform]=${platform}&fields[builds]=version&limit=200`;
  let latest = 0;
  while (url) {
    const page = await ascGet(token, url);
    for (const b of page.data ?? []) {
      const n = buildNumberOf(b.attributes?.version);
      if (n != null && n > latest) latest = n;
    }
    url = page.links?.next ?? null;
  }
  return latest;
}
