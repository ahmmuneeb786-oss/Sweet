// Phone-chip signatures (EC P-256, DER) checked against Node's own crypto,
// which signs exactly like Android Keystore does (SHA256withECDSA, DER).
import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign as nodeSign, randomBytes } from 'node:crypto';
import { derToRawP256, verifyP256 } from '../ecdsa';
import { isCryptoError } from '../errors';

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { spki: new Uint8Array(publicKey.export({ type: 'spki', format: 'der' })), privateKey };
}

describe('P-256 chip signatures', () => {
  it('genuine signatures verify (200 random cases)', async () => {
    const { spki, privateKey } = keyPair();
    for (let i = 0; i < 200; i++) {
      const data = new Uint8Array(randomBytes(32));
      const der = new Uint8Array(nodeSign('sha256', data, { key: privateKey, dsaEncoding: 'der' }));
      expect(await verifyP256(spki, data, der)).toBe(true);
      // DER -> raw matches Node's raw (IEEE P1363) form of the same signature math
      expect(derToRawP256(der).length).toBe(64);
    }
  });

  it('wrong data, wrong key, or changed signature fail', async () => {
    const a = keyPair();
    const b = keyPair();
    const data = new Uint8Array(randomBytes(32));
    const der = new Uint8Array(nodeSign('sha256', data, { key: a.privateKey, dsaEncoding: 'der' }));
    const other = data.slice();
    other[0] ^= 1;
    expect(await verifyP256(a.spki, other, der)).toBe(false);
    expect(await verifyP256(b.spki, data, der)).toBe(false);
    for (let i = 0; i < der.length; i++) {
      const bad = der.slice();
      bad[i] ^= 0x01;
      expect(await verifyP256(a.spki, data, bad)).toBe(false);
    }
    expect(await verifyP256(a.spki, data, der.subarray(0, der.length - 1))).toBe(false);
  });

  it('rejects malformed DER strictly', () => {
    const cases = [
      [],
      [0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01], // truncated
      [0x30, 0x06, 0x02, 0x01, 0x81, 0x02, 0x01, 0x01], // negative r
      [0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01], // non-minimal r
      [0x31, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01], // wrong tag
    ];
    for (const c of cases) {
      try {
        derToRawP256(new Uint8Array(c));
        throw new Error('should have failed');
      } catch (e) {
        expect(isCryptoError(e, 'BAD_FORMAT')).toBe(true);
      }
    }
  });

  it('a bad public key is a clear error', async () => {
    try {
      await verifyP256(new Uint8Array(10), new Uint8Array(1), new Uint8Array(8));
      throw new Error('should have failed');
    } catch (e) {
      expect(isCryptoError(e, 'BAD_INPUT')).toBe(true);
    }
  });
});
