import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GOOGLE_ROOT_KEY_SHA256, parseCert, readDer, verifyAttestation, type AttestOptions } from './attestation';
import { REAL_REDMI_CHAIN, REAL_REDMI_DEBUG_DIGEST, TEST_CERTS, TEST_MID_SERIAL, TEST_ROOT_KEY_SHA256 } from './attestation.fixtures';

const der = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const chain = (leaf: keyof typeof TEST_CERTS) => [der(TEST_CERTS[leaf]), der(TEST_CERTS.mid), der(TEST_CERTS.root)];
const CHALLENGE = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const DIGEST = 'a'.repeat(64);
const opts = (o: Partial<AttestOptions> = {}): AttestOptions => ({
  challenge: CHALLENGE,
  packageName: 'com.sweet.app',
  appDigests: [DIGEST],
  revoked: new Set(),
  ...o,
});

describe('hardware attestation (3e-d-2)', () => {
  // The fixtures use a FAKE root; pin it only for these tests.
  beforeAll(() => GOOGLE_ROOT_KEY_SHA256.push(TEST_ROOT_KEY_SHA256));
  afterAll(() => GOOGLE_ROOT_KEY_SHA256.splice(GOOGLE_ROOT_KEY_SHA256.indexOf(TEST_ROOT_KEY_SHA256), 1));

  it('the real Google roots stay pinned', () => {
    expect(GOOGLE_ROOT_KEY_SHA256).toContain('feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae');
    expect(GOOGLE_ROOT_KEY_SHA256).toContain('3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec');
  });

  it('green: chip (TEE), locked bootloader, verified boot, the real app', async () => {
    expect(await verifyAttestation(chain('green'), opts())).toEqual({ level: 'green', reasons: [] });
  });

  it('red: unlocked bootloader', async () => {
    const r = await verifyAttestation(chain('unlocked'), opts());
    expect(r.level).toBe('red');
    expect(r.reasons).toEqual(['bootloader_unlocked']);
  });

  it('red: modified system (self-signed boot, bootloader locked again)', async () => {
    const r = await verifyAttestation(chain('modified'), opts());
    expect(r).toEqual({ level: 'red', reasons: ['system_modified'] });
  });

  it('red: not the real Sweet (other package or other signing key)', async () => {
    expect((await verifyAttestation(chain('fakeapp'), opts())).reasons).toEqual(['not_genuine_app']);
    expect((await verifyAttestation(chain('green'), opts({ appDigests: ['b'.repeat(64)] }))).reasons).toEqual(['not_genuine_app']);
    // app check not configured yet: skipped
    expect((await verifyAttestation(chain('fakeapp'), opts({ appDigests: [] }))).level).toBe('green');
  });

  it('red: a revoked (leaked) chip key anywhere in the chain', async () => {
    expect(await verifyAttestation(chain('green'), opts({ revoked: new Set([TEST_MID_SERIAL]) }))).toEqual({ level: 'red', reasons: ['revoked_key'] });
    // list unavailable: that part is skipped, never blocks
    expect((await verifyAttestation(chain('green'), opts({ revoked: null }))).level).toBe('green');
  });

  it('yellow: software-only statements prove nothing (even "unlocked")', async () => {
    expect(await verifyAttestation(chain('software'), opts())).toEqual({ level: 'yellow', reasons: ['software_only'] });
  });

  it('yellow: an old chain (other challenge) can only say "can’t prove"', async () => {
    const r = await verifyAttestation(chain('green'), opts({ challenge: new Uint8Array(32) }));
    expect(r).toEqual({ level: 'yellow', reasons: ['stale_challenge'] });
  });

  it('yellow: no chain, junk, broken signatures, unknown root', async () => {
    expect((await verifyAttestation([], opts())).reasons).toEqual(['no_chain']);
    expect((await verifyAttestation([new Uint8Array([1, 2, 3])], opts())).reasons).toEqual(['bad_chain']);
    // leaf + root without the middle: the leaf isn't signed by the root
    expect((await verifyAttestation([der(TEST_CERTS.green), der(TEST_CERTS.root)], opts())).reasons).toEqual(['bad_chain']);
    // a flipped byte in the leaf's signed part
    const bad = der(TEST_CERTS.green);
    bad[200] ^= 1;
    expect((await verifyAttestation([bad, der(TEST_CERTS.mid), der(TEST_CERTS.root)], opts())).level).toBe('yellow');
    // chain ends somewhere that isn't a pinned root
    expect((await verifyAttestation([der(TEST_CERTS.green), der(TEST_CERTS.mid)], opts())).reasons).toEqual(['unknown_root']);
    // the statement is not on the first certificate
    expect((await verifyAttestation([der(TEST_CERTS.mid), der(TEST_CERTS.root)], opts())).reasons).toEqual(['bad_chain']);
  });

  it('a REAL chain from the Redmi (Google root): green; wrong challenge → yellow; other signing key → red', async () => {
    const real = REAL_REDMI_CHAIN.map(der);
    const o = opts({ appDigests: [REAL_REDMI_DEBUG_DIGEST] });
    expect(await verifyAttestation(real, o)).toEqual({ level: 'green', reasons: [] });
    expect((await verifyAttestation(real, { ...o, challenge: new Uint8Array(32) })).reasons).toEqual(['stale_challenge']);
    expect((await verifyAttestation(real, { ...o, appDigests: ['b'.repeat(64)] })).reasons).toEqual(['not_genuine_app']);
  });

  it('DER reader: long lengths, high tag numbers, refuses overflow', () => {
    expect(readDer(new Uint8Array([0xbf, 0x85, 0x40, 0x01, 0x00])).node.tag).toBe(704);
    expect(readDer(new Uint8Array([0x04, 0x81, 0x01, 0x07])).node.value).toEqual(new Uint8Array([7]));
    expect(() => readDer(new Uint8Array([0x04, 0x05, 0x01]))).toThrow();
    expect(() => readDer(new Uint8Array([0x04, 0x80]))).toThrow(); // indefinite length isn't DER
    expect(parseCert(der(TEST_CERTS.mid)).serial).toBe(TEST_MID_SERIAL);
  });
});
