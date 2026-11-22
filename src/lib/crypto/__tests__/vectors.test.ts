// 1) Official published test vectors: our library must give exactly these bytes.
// 2) Cross-checks: libsodium vs a completely separate implementation (noble),
//    on random inputs. Two independent codebases agreeing = the maths is right.
import { beforeAll, describe, expect, it } from 'vitest';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { argon2id } from '@noble/hashes/argon2.js';
import { initCrypto, sodium } from '../sodium';
import { fromHex, toHex, utf8 } from '../bytes';

beforeAll(initCrypto);

function rnd(n: number): Uint8Array {
  return sodium().randombytes_buf(n);
}
function rndLen(max: number): number {
  return sodium().randombytes_uniform(max + 1);
}

describe('official test vectors', () => {
  it('X25519 (RFC 7748 section 6.1)', () => {
    const s = sodium();
    const aSk = fromHex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a');
    const bSk = fromHex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb');
    expect(toHex(s.crypto_scalarmult_base(aSk))).toBe('8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a');
    expect(toHex(s.crypto_scalarmult_base(bSk))).toBe('de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f');
    const shared = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
    expect(toHex(s.crypto_scalarmult(aSk, s.crypto_scalarmult_base(bSk)))).toBe(shared);
    expect(toHex(s.crypto_scalarmult(bSk, s.crypto_scalarmult_base(aSk)))).toBe(shared);
  });

  it('Ed25519 (RFC 8032 section 7.1, tests 1 and 2)', () => {
    const s = sodium();
    const cases = [
      {
        seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
        pk: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
        msg: '',
        sig: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
      },
      {
        seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
        pk: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
        msg: '72',
        sig: '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
      },
    ];
    for (const c of cases) {
      const kp = s.crypto_sign_seed_keypair(fromHex(c.seed));
      expect(toHex(kp.publicKey)).toBe(c.pk);
      expect(toHex(s.crypto_sign_detached(fromHex(c.msg), kp.privateKey))).toBe(c.sig);
      expect(s.crypto_sign_verify_detached(fromHex(c.sig), fromHex(c.msg), kp.publicKey)).toBe(true);
    }
  });

  it('BLAKE2b-512 (RFC 7693 appendix A, "abc")', () => {
    expect(toHex(sodium().crypto_generichash(64, utf8('abc'), null))).toBe(
      'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923',
    );
  });
});

describe('cross-check libsodium against an independent implementation', () => {
  it('XChaCha20-Poly1305: 300 random cases, both directions', () => {
    const s = sodium();
    for (let i = 0; i < 300; i++) {
      const key = rnd(32);
      const nonce = rnd(24);
      const ad = rnd(rndLen(64) || 1).subarray(0, rndLen(64));
      const pt = rnd(rndLen(2048) || 1).subarray(0, rndLen(2048));
      const a = s.crypto_aead_xchacha20poly1305_ietf_encrypt(pt, ad, null, nonce, key);
      const b = xchacha20poly1305(key, nonce, ad).encrypt(pt);
      expect(toHex(a)).toBe(toHex(b));
      expect(toHex(s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b, ad, nonce, key))).toBe(toHex(pt));
    }
  });

  it('Ed25519: 100 random keys and messages', () => {
    const s = sodium();
    for (let i = 0; i < 100; i++) {
      const seed = rnd(32);
      const msg = rnd(rndLen(512) || 1).subarray(0, rndLen(512));
      const kp = s.crypto_sign_seed_keypair(seed);
      expect(toHex(kp.publicKey)).toBe(toHex(ed25519.getPublicKey(seed)));
      expect(toHex(s.crypto_sign_detached(msg, kp.privateKey))).toBe(toHex(ed25519.sign(msg, seed)));
    }
  });

  it('X25519: 100 random key pairs', () => {
    const s = sodium();
    for (let i = 0; i < 100; i++) {
      const a = rnd(32);
      const b = rnd(32);
      const bPub = s.crypto_scalarmult_base(b);
      expect(toHex(bPub)).toBe(toHex(x25519.getPublicKey(b)));
      expect(toHex(s.crypto_scalarmult(a, bPub))).toBe(toHex(x25519.getSharedSecret(a, bPub)));
    }
  });

  it('keyed BLAKE2b: 200 random cases', () => {
    const s = sodium();
    for (let i = 0; i < 200; i++) {
      const key = rnd(32 + rndLen(32));
      const msg = rnd(rndLen(1024) || 1).subarray(0, rndLen(1024));
      const len = 16 + rndLen(48);
      expect(toHex(s.crypto_generichash(len, msg, key))).toBe(toHex(blake2b(msg, { key, dkLen: len })));
    }
  });

  it('Argon2id: matches noble for several settings', () => {
    const s = sodium();
    // Small memory so the pure-JS reference stays fast; the algorithm is the same.
    for (const [t, mKiB] of [
      [1, 64],
      [2, 256],
      [3, 1024],
    ]) {
      const pw = rnd(1 + rndLen(40));
      const salt = rnd(16);
      const a = s.crypto_pwhash(32, pw, salt, t, mKiB * 1024, s.crypto_pwhash_ALG_ARGON2ID13);
      const b = argon2id(pw, salt, { t, m: mKiB, p: 1, dkLen: 32 });
      expect(toHex(a)).toBe(toHex(b));
    }
  });
});
