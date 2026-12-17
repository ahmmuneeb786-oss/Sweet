// Server rules for Sweet ID, tested on the PC (the same file runs in the edge function).
import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign as nodeSign, randomBytes } from 'node:crypto';
import * as L from './logic';

const PEPPER = new Uint8Array(32).fill(7);

describe('usernames and names', () => {
  it('normalises and validates usernames', () => {
    expect(L.normalizeUsername('  Ali_99 ')).toBe('ali_99');
    for (const bad of ['ab', 'a'.repeat(25), 'ali baba', 'ali@x', 'Ālī', '', null, 5]) expect(L.normalizeUsername(bad)).toBeNull();
  });
  it('cleans display names', () => {
    expect(L.cleanDisplayName('  Sweet 🍬 ')).toBe('Sweet 🍬');
    expect(L.cleanDisplayName('a\u0000b')).toBe('ab');
    expect(L.cleanDisplayName('')).toBeNull();
    expect(L.cleanDisplayName('x'.repeat(41))).toBeNull();
  });
});

describe('base64url', () => {
  it('round-trips and is strict', () => {
    for (let n = 0; n < 50; n++) {
      const b = new Uint8Array(randomBytes(n));
      expect(Array.from(L.fromB64url(L.toB64url(b))!)).toEqual(Array.from(b));
    }
    for (const bad of ['a', 'ab+/', 'AB', 'abc=', 5, null]) expect(L.fromB64url(bad)).toBeNull();
    expect(L.fromB64url('A'.repeat(100), 10)).toBeNull(); // too long
  });
});

describe('peppers and blind index', () => {
  it('same input = same index; different names, jobs and peppers differ', async () => {
    const p = await L.derivePeppers(PEPPER);
    expect(await L.loginLookup(p, 'ali')).toBe(await L.loginLookup(p, 'ali'));
    expect(await L.loginLookup(p, 'ali')).not.toBe(await L.loginLookup(p, 'ali2'));
    const p2 = await L.derivePeppers(new Uint8Array(32).fill(8));
    expect(await L.loginLookup(p, 'ali')).not.toBe(await L.loginLookup(p2, 'ali'));
    expect(L.toB64url(p.lookup)).not.toBe(L.toB64url(p.verifier));
    await expect(L.derivePeppers(new Uint8Array(16))).rejects.toThrow();
  });
  it('network buckets change every day and never contain the address', async () => {
    const p = await L.derivePeppers(PEPPER);
    const a = await L.networkBucket(p, 'login', '1.2.3.4', new Date('2026-11-17T10:00:00Z'));
    const b = await L.networkBucket(p, 'login', '1.2.3.4', new Date('2026-11-17T23:00:00Z'));
    const c = await L.networkBucket(p, 'login', '1.2.3.4', new Date('2026-11-18T01:00:00Z'));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain('1.2.3.4');
  });
});

describe('Argon2 settings', () => {
  it('fake settings look real, are stable per name, and pass validation', async () => {
    const p = await L.derivePeppers(PEPPER);
    const f1 = await L.fakeArgon2Params(p, 'ghost');
    expect(await L.fakeArgon2Params(p, 'ghost')).toBe(f1);
    expect(await L.fakeArgon2Params(p, 'ghost2')).not.toBe(f1);
    expect(L.validArgon2Params(L.fromB64url(f1))).toBe(true);
  });
  it('rejects weak or oversized settings', () => {
    const mk = (ops: number, mem: number, v = 1) => {
      const b = new Uint8Array(25);
      const dv = new DataView(b.buffer);
      b[0] = v;
      dv.setUint32(1, ops);
      dv.setUint32(5, mem);
      return b;
    };
    expect(L.validArgon2Params(mk(3, 65536))).toBe(true);
    expect(L.validArgon2Params(mk(1, 65536))).toBe(false);
    expect(L.validArgon2Params(mk(11, 65536))).toBe(false);
    expect(L.validArgon2Params(mk(3, 1024))).toBe(false);
    expect(L.validArgon2Params(mk(3, 300 * 1024))).toBe(false);
    expect(L.validArgon2Params(mk(3, 65536, 2))).toBe(false);
    expect(L.validArgon2Params(new Uint8Array(24))).toBe(false);
    expect(L.validArgon2Params(null)).toBe(false);
  });
});

describe('phone chip signatures', () => {
  it('verifies genuine and rejects forged / malformed', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }));
    expect(await L.validP256PublicKey(spki)).toBe(true);
    expect(await L.validP256PublicKey(new Uint8Array(91))).toBe(false);
    const data = new Uint8Array(randomBytes(32));
    const der = new Uint8Array(nodeSign('sha256', data, { key: privateKey, dsaEncoding: 'der' }));
    expect(await L.verifyChipSignature(spki, data, der)).toBe(true);
    const other = data.slice();
    other[5] ^= 1;
    expect(await L.verifyChipSignature(spki, other, der)).toBe(false);
    for (let i = 0; i < der.length; i++) {
      const bad = der.slice();
      bad[i] ^= 1;
      expect(await L.verifyChipSignature(spki, data, bad)).toBe(false);
    }
  });
});

describe('the login decision (both proofs)', () => {
  const now = new Date('2026-11-17T12:00:00Z');
  const base = { accountExists: true, lockedUntil: null, now, passwordOk: true, hasActivePhone: true, signatureOk: true };
  it('needs password AND fingerprint once a phone is registered', () => {
    expect(L.decideLogin(base)).toBe('ok');
    expect(L.decideLogin({ ...base, signatureOk: false })).toBe('needs_device');
    expect(L.decideLogin({ ...base, passwordOk: false })).toBe('invalid');
    expect(L.decideLogin({ ...base, passwordOk: false, signatureOk: false })).toBe('invalid');
  });
  it('unknown account and wrong password look identical', () => {
    expect(L.decideLogin({ ...base, accountExists: false })).toBe('invalid');
    expect(L.decideLogin({ ...base, passwordOk: false })).toBe('invalid');
  });
  it('lockout wins until it expires, even with the right password', () => {
    expect(L.decideLogin({ ...base, lockedUntil: new Date('2026-11-17T12:10:00Z') })).toBe('locked');
    expect(L.decideLogin({ ...base, lockedUntil: new Date('2026-11-17T11:50:00Z') })).toBe('ok');
  });
  it('before a phone is registered, the password is enough', () => {
    expect(L.decideLogin({ ...base, hasActivePhone: false, signatureOk: false })).toBe('ok');
  });
});

describe('when a login needs the fingerprint (phoneRequiredForLogin)', () => {
  const now = new Date('2026-11-17T12:00:00Z');
  const login = (x: Parameters<typeof L.phoneRequiredForLogin>[0], signatureOk: boolean) =>
    L.decideLogin({
      accountExists: true, lockedUntil: null, now, passwordOk: true, signatureOk,
      hasActivePhone: L.phoneRequiredForLogin(x),
    });
  it('an unactivated account is password-only, with or without a leftover phone (#52)', () => {
    expect(login({ activated: false, mode: null, hasPhone: false }, false)).toBe('ok');
    expect(login({ activated: false, mode: null, hasPhone: true }, false)).toBe('ok');
    expect(login({ activated: false, mode: 'biometric', hasPhone: true }, false)).toBe('ok');
  });
  it('an activated account with a phone needs the fingerprint', () => {
    expect(login({ activated: true, mode: 'biometric', hasPhone: true }, false)).toBe('needs_device');
    expect(login({ activated: true, mode: 'biometric', hasPhone: true }, true)).toBe('ok');
    expect(login({ activated: true, mode: 'screen_lock', hasPhone: true }, false)).toBe('needs_device');
  });
  it('an activated account never falls back to password-only when its phone is gone', () => {
    expect(login({ activated: true, mode: 'biometric', hasPhone: false }, false)).toBe('needs_device');
    expect(login({ activated: true, mode: 'screen_lock', hasPhone: false }, false)).toBe('needs_device');
  });
  it('an activated Candy Key account with no phone is not asked for a fingerprint', () => {
    expect(login({ activated: true, mode: 'candy_key', hasPhone: false }, false)).toBe('ok');
  });
  it('an activated Candy Key account that does have a phone still needs it', () => {
    expect(login({ activated: true, mode: 'candy_key', hasPhone: true }, false)).toBe('needs_device');
  });
});

describe('session platform (unactivated: 1 web + 1 app)', () => {
  it('only "app" counts as the app; anything else is web', () => {
    expect(L.sessionPlatform('app')).toBe('app');
    expect(L.sessionPlatform('web')).toBe('web');
    for (const odd of [undefined, null, '', 'APP', 'ios', 'android', 5, {}, ['app']]) expect(L.sessionPlatform(odd)).toBe('web');
  });
  it('reads the session id of a real-shaped access token', () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'u', session_id: '3f2b8c1e-5a77-4c0e-9d11-0a1b2c3d4e5f', exp: 1 })).toString('base64url');
    expect(L.sessionIdFromJwt(`aaa.${payload}.sig`)).toBe('3f2b8c1e-5a77-4c0e-9d11-0a1b2c3d4e5f');
    expect(L.sessionIdFromJwt('not-a-token')).toBeNull();
  });
});

describe('Candy Match', () => {
  const rnd = (n: number) => new Uint8Array(randomBytes(n));

  it('commit binds the key and nonce', async () => {
    const pub = rnd(1219);
    const n = rnd(32);
    const c = await L.candyCommit(pub, n);
    expect(await L.candyCommit(pub, n)).toBe(c);
    const pub2 = pub.slice();
    pub2[0] ^= 1;
    expect(await L.candyCommit(pub2, n)).not.toBe(c);
    expect(await L.candyCommit(pub, rnd(32))).not.toBe(c);
  });

  it('both sides get the same 4 candies; any change gives different ones (almost always)', async () => {
    const pub = rnd(1219);
    const dn = rnd(32);
    const pn = rnd(32);
    const a = await L.candiesFor(pub, dn, pn);
    expect(a.length).toBe(4);
    expect(a.every((c) => (L.CANDIES as readonly string[]).includes(c))).toBe(true);
    expect(await L.candiesFor(pub, dn, pn)).toEqual(a);
    let same = 0;
    for (let i = 0; i < 200; i++) if ((await L.candiesFor(pub, dn, rnd(32))).join('') === a.join('')) same++;
    expect(same).toBeLessThan(2); // 1 in ~a million per try
  });

  it('32 distinct candies', () => {
    expect(new Set(L.CANDIES).size).toBe(32);
  });

  it('approval signature covers the request, commit, nonce, sealed key AND the removed device', async () => {
    const h = rnd(32);
    const base = await L.approvalMessage('req-1', 'commit', 'nonce', h, '');
    expect(L.toB64url(await L.approvalMessage('req-1', 'commit', 'nonce', h, ''))).toBe(L.toB64url(base));
    for (const other of [
      await L.approvalMessage('req-2', 'commit', 'nonce', h, ''),
      await L.approvalMessage('req-1', 'commit2', 'nonce', h, ''),
      await L.approvalMessage('req-1', 'commit', 'nonce2', h, ''),
      await L.approvalMessage('req-1', 'commit', 'nonce', rnd(32), ''),
      await L.approvalMessage('req-1', 'commit', 'nonce', h, 'device-x'),
    ]) expect(L.toB64url(other)).not.toBe(L.toB64url(base));
  });

  it('removal message is tied to the challenge and the device', async () => {
    const ch = rnd(32);
    const a = await L.removalMessage(ch, 'dev-1');
    expect(L.toB64url(await L.removalMessage(ch, 'dev-2'))).not.toBe(L.toB64url(a));
    expect(L.toB64url(await L.removalMessage(rnd(32), 'dev-1'))).not.toBe(L.toB64url(a));
  });

  it('reads the session id from an access token', () => {
    const payload = L.toB64url(L.utf8(JSON.stringify({ sub: 'u', session_id: 'abc-123' })));
    expect(L.sessionIdFromJwt(`x.${payload}.y`)).toBe('abc-123');
    expect(L.sessionIdFromJwt('garbage')).toBeNull();
  });
});

describe('reading the sign-in token', () => {
  it('strips "Bearer " (any case, extra spaces) and nothing else', () => {
    expect(L.bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(L.bearerToken('bearer   abc')).toBe('abc');
    expect(L.bearerToken('BEARER abc')).toBe('abc');
    expect(L.bearerToken('Bearerabc')).toBe('');
    expect(L.bearerToken('Basic abc')).toBe('');
    expect(L.bearerToken(null)).toBe('');
  });
  it('a real token round-trips into its session id', () => {
    const payload = L.toB64url(L.utf8(JSON.stringify({ session_id: 'sess-1' })));
    expect(L.sessionIdFromJwt(L.bearerToken(`Bearer x.${payload}.y`))).toBe('sess-1');
  });
});

describe('important actions', () => {
  it('action signatures are tied to purpose, challenge and the exact change', async () => {
    const ch = new Uint8Array(randomBytes(32));
    const d = new Uint8Array(randomBytes(32));
    const a = L.toB64url(await L.actionMessage('pin-set', ch, d));
    expect(L.toB64url(await L.actionMessage('pin-set', ch, d))).toBe(a);
    expect(L.toB64url(await L.actionMessage('candy-key', ch, d))).not.toBe(a);
    expect(L.toB64url(await L.actionMessage('pin-set', new Uint8Array(randomBytes(32)), d))).not.toBe(a);
    expect(L.toB64url(await L.actionMessage('pin-set', ch, new Uint8Array(randomBytes(32))))).not.toBe(a);
  });
  it('PIN, password and Candy Key verifiers never collide for the same key bytes', async () => {
    const p = await L.derivePeppers(PEPPER);
    const k = new Uint8Array(32).fill(9);
    const all = [await L.pinVerifier(p, k), await L.loginVerifier(p, k), await L.candyVerifier(p, k)];
    expect(new Set(all).size).toBe(3);
  });
});
