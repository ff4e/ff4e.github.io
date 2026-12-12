/**
 * The TestFlight lanes' pure parts (`tools/testflight-lib.mjs`, `tools/asc-api.mjs`): what
 * `--build` accepts, the build-number check against App Store Connect, the export options, and
 * the API key's resolution and token. The lanes themselves need Xcode and the developer account;
 * these are the decisions inside them that can go wrong without either.
 */
import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, verify } from 'node:crypto';
import { exportOptionsPlist, parseBuildArgs, pickBuildNumber } from '../tools/testflight-lib.mjs';
import { ascJwt, resolveAscAuth, xcodeAuthArgs } from '../tools/asc-api.mjs';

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
