/**
 * The TestFlight lanes' pure parts (`tools/testflight-lib.mjs`, `tools/asc-api.mjs`): what
 * `--build` accepts, the build-number check against App Store Connect, the export options, and
 * the API key's resolution and token. The lanes themselves need Xcode and the developer account;
 * these are the decisions inside them that can go wrong without either.
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, verify } from 'node:crypto';
import { resolve } from 'node:path';
import { ascCheckFailure, exportOptionsPlist, parseBuildArgs, pickBuildNumber } from '../tools/testflight-lib.mjs';
import { appVersion, storeVersion, versionInBundle } from '../tools/app-version.mjs';
import { ascJwt, buildNumberOf, resolveAscAuth, xcodeAuthArgs } from '../tools/asc-api.mjs';

describe('parseBuildArgs', () => {
  it('takes a positive integer or next, and --upload', () => {
    expect(parseBuildArgs(['--build', '14'])).toMatchObject({ build: '14', upload: false });
    expect(parseBuildArgs(['--upload', '--build', 'next'])).toMatchObject({ build: 'next', upload: true });
  });

  it('refuses a missing, zero, padded or non-numeric build', () => {
    for (const argv of [[], ['--build'], ['--build', '0'], ['--build', '014'], ['--build', '1.2'], ['--build', '--upload']]) {
      expect(parseBuildArgs(argv)).toBeNull();
    }
  });
});

describe('the version every platform carries', () => {
  it("is package.json's, without a zero patch", () => {
    expect(storeVersion('1.2.0')).toBe('1.2');
    expect(storeVersion('1.2.10')).toBe('1.2.10');
    expect(storeVersion('2.0.0')).toBe('2.0');
    expect(() => storeVersion('1.2')).toThrow(/MAJOR\.MINOR\.PATCH/);
    expect(appVersion()).toMatch(/^\d+\.\d+(\.\d+)?$/);
  });

  it('is read from the live site whatever its major and minor are', () => {
    expect(versionInBundle('x={version:"1.2.0",hash:"a"}')).toBe('1.2.0');
    expect(versionInBundle('console.info("Fish Fillets 4ever v1.0.64 (")')).toBe('1.0.64');
    expect(versionInBundle('no version')).toBeNull();
  });
});

describe('pickBuildNumber', () => {
  it('refuses a number App Store Connect already has, or a lower one', () => {
    expect(pickBuildNumber('13', 13).error).toMatch(/not higher than 13.*--build 14/);
    expect(pickBuildNumber('12', 13).error).toBeDefined();
  });

  it('keeps a higher number as asked, gaps included', () => {
    expect(pickBuildNumber('14', 13)).toEqual({ build: '14' });
    expect(pickBuildNumber('20', 13)).toEqual({ build: '20' });
  });

  it('next is one past the latest, 1 for a platform with none', () => {
    expect(pickBuildNumber('next', 13)).toEqual({ build: '14' });
    expect(pickBuildNumber('next', 0)).toEqual({ build: '1' });
  });

  it('without the key: any number passes unchecked, next cannot be known', () => {
    expect(pickBuildNumber('3', null)).toEqual({ build: '3' });
    expect(pickBuildNumber('next', null).error).toMatch(/ASC_KEY_ID/);
  });
});

describe('buildNumberOf', () => {
  it('compares a dotted build by its integer part', () => {
    expect(buildNumberOf('30')).toBe(30);
    expect(buildNumberOf('30.1')).toBe(30);
    expect(buildNumberOf('')).toBeNull();
    expect(buildNumberOf(undefined)).toBeNull();
  });
});

describe('ascCheckFailure', () => {
  const offline = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) });
  const refused = Object.assign(new Error('App Store Connect 401 for /v1/apps: …'), { status: 401 });
  const name = 'tvOS';

  it('names why App Store Connect could not be reached', () => {
    expect(ascCheckFailure(offline, { upload: false, requested: '14', name }).message).toMatch(/fetch failed \(ENOTFOUND\)/);
  });

  it('archive-only with a number: warns and carries on, without the credentials hint', () => {
    const f = ascCheckFailure(offline, { upload: false, requested: '14', name });
    expect(f.fatal).toBe(false);
    expect(f.message).not.toMatch(/ASC_ISSUER_ID/);
  });

  it('an upload or --build next stops when it cannot check', () => {
    expect(ascCheckFailure(offline, { upload: true, requested: '14', name }).fatal).toBe(true);
    expect(ascCheckFailure(offline, { upload: false, requested: 'next', name }).fatal).toBe(true);
  });

  it('a refused key always stops, with the credentials hint', () => {
    for (const e of [refused, Object.assign(new Error('403'), { status: 403 })]) {
      const f = ascCheckFailure(e, { upload: false, requested: '14', name });
      expect(f.fatal).toBe(true);
      expect(f.message).toMatch(/ASC_ISSUER_ID/);
    }
  });
});

describe('exportOptionsPlist', () => {
  const keys = (xml) => Object.fromEntries([...xml.matchAll(/<key>(\w+)<\/key><(\w+)(?:\/>|>([^<]*)<\/\2>)/g)].map((m) => [m[1], m[3] ?? m[2]]));

  it('exports for App Store Connect with the build number left as archived', () => {
    expect(keys(exportOptionsPlist({ team: 'ABCDE12345', destination: 'upload' }))).toEqual({
      method: 'app-store-connect',
      teamID: 'ABCDE12345',
      signingStyle: 'automatic',
      destination: 'upload',
      manageAppVersionAndBuildNumber: 'false',
    });
    expect(keys(exportOptionsPlist({ team: 'ABCDE12345', destination: 'export' })).destination).toBe('export');
  });
});

describe('the App Store Connect API key', () => {
  it('is off when neither id is set, and refuses one without the other', () => {
    expect(resolveAscAuth({}, '/h')).toBeNull();
    expect(xcodeAuthArgs(null)).toEqual([]);
    expect(() => resolveAscAuth({ ASC_KEY_ID: 'K' }, '/h')).toThrow(/ASC_ISSUER_ID/);
    expect(() => resolveAscAuth({ ASC_ISSUER_ID: 'I' }, '/h')).toThrow(/ASC_KEY_ID/);
  });

  it("finds the key where Apple's tools look, unless ASC_KEY_PATH says otherwise", () => {
    const auth = resolveAscAuth({ ASC_KEY_ID: 'K1', ASC_ISSUER_ID: 'I1' }, '/h');
    expect(auth).toEqual({ keyID: 'K1', issuerID: 'I1', keyPath: '/h/.appstoreconnect/private_keys/AuthKey_K1.p8' });
    expect(xcodeAuthArgs(auth)).toEqual([
      '-authenticationKeyPath', auth.keyPath, '-authenticationKeyID', 'K1', '-authenticationKeyIssuerID', 'I1',
    ]);
    expect(resolveAscAuth({ ASC_KEY_ID: 'K1', ASC_ISSUER_ID: 'I1', ASC_KEY_PATH: '/k.p8' }, '/h').keyPath).toBe('/k.p8');
  });

  it('makes a relative ASC_KEY_PATH absolute, so xcodebuild in ios/App finds the same file', () => {
    expect(resolveAscAuth({ ASC_KEY_ID: 'K1', ASC_ISSUER_ID: 'I1', ASC_KEY_PATH: 'keys/k.p8' }, '/h').keyPath).toBe(resolve('keys/k.p8'));
  });

  it('signs a token App Store Connect can verify: ES256, r‖s, 20 minutes', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const token = ascJwt({ keyID: 'K1', issuerID: 'I1' }, pem, 1000);
    const [head, body, sig] = token.split('.');
    const json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString());
    expect(json(head)).toEqual({ alg: 'ES256', kid: 'K1', typ: 'JWT' });
    expect(json(body)).toEqual({ iss: 'I1', iat: 1000, exp: 2200, aud: 'appstoreconnect-v1' });
    const raw = Buffer.from(sig, 'base64url');
    expect(raw).toHaveLength(64);
    expect(verify('sha256', Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, raw)).toBe(true);
  });
});
