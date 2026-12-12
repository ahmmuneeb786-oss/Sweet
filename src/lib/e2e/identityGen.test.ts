import { beforeAll, describe, expect, it } from 'vitest';
import { encodeHybridPublicKey, generateHybridKeyPair, generateSigningKeyPair, initCrypto } from '../crypto';
import {
  decodeIdentitySecretsV2,
  encodeIdentitySecretsV2,
  retireStatement,
  trustedGenerations,
  vouchForOld,
  type HistoryRow,
  type PublicGen,
} from './identityGen';

const ALI = '11111111-1111-4111-8111-111111111111';

function makeGen(generation: number) {
  const s = generateSigningKeyPair();
  const h = generateHybridKeyPair();
  return {
    secret: { generation, signSeed: s.seed, hybrid: h.secretKey },
    pub: { generation, signPub: s.publicKey, hybridPub: encodeHybridPublicKey(h.publicKey) } as PublicGen,
  };
}

describe('Reset my keys: generations (3e-e)', () => {
  beforeAll(async () => {
    await initCrypto();
  });

  it('identity secrets v2: round trip, newest first, refuses bad input', () => {
    const g3 = makeGen(3), g2 = makeGen(2), g1 = makeGen(1);
    const bytes = encodeIdentitySecretsV2([g3.secret, g2.secret, g1.secret]);
    expect(bytes[0]).toBe(2);
    expect(bytes.length).toBe(2 + 3 * 135);
    const back = decodeIdentitySecretsV2(bytes);
    expect(back.map((g) => g.generation)).toEqual([3, 2, 1]);
    expect(back[0].signSeed).toEqual(g3.secret.signSeed);
    expect(back[2].hybrid.mlkemSeed).toEqual(g1.secret.hybrid.mlkemSeed);
    // order must go down, no duplicates, count must match the length
    expect(() => encodeIdentitySecretsV2([g1.secret, g2.secret])).toThrow();
    expect(() => encodeIdentitySecretsV2([])).toThrow();
    expect(() => decodeIdentitySecretsV2(bytes.slice(0, bytes.length - 1))).toThrow();
    const swapped = bytes.slice();
    swapped[0] = 1;
    expect(() => decodeIdentitySecretsV2(swapped)).toThrow();
  });

  it('history chain: old generations trusted only through vouches from the current keys', () => {
    const g1 = makeGen(1), g2 = makeGen(2), g3 = makeGen(3);
    const h2: HistoryRow = { ...g2.pub, vouch: retireStatement(ALI, g3.secret.signSeed, g2.pub).vouch };
    const h1: HistoryRow = { ...g1.pub, vouch: vouchForOld(g2.secret.signSeed, ALI, 1, g1.pub.signPub, g1.pub.hybridPub) };
    const ok = trustedGenerations(ALI, g3.pub, [h1, h2]);
    expect([...ok.keys()].sort()).toEqual([1, 2, 3]);
    expect(ok.get(1)!.signPub).toEqual(g1.pub.signPub);
  });

  it('a fake "old key" from a hacked server is not trusted (and breaks the chain below it)', () => {
    const g1 = makeGen(1), g2 = makeGen(2), g3 = makeGen(3), evil = makeGen(2);
    // the server swaps generation 2 for its own key, vouched by itself
    const fake: HistoryRow = { ...evil.pub, vouch: vouchForOld(evil.secret.signSeed, ALI, 2, evil.pub.signPub, evil.pub.hybridPub) };
    const h1: HistoryRow = { ...g1.pub, vouch: vouchForOld(g2.secret.signSeed, ALI, 1, g1.pub.signPub, g1.pub.hybridPub) };
    expect([...trustedGenerations(ALI, g3.pub, [h1, fake]).keys()]).toEqual([3]);
    // a vouch for another account doesn't count
    const other: HistoryRow = { ...g2.pub, vouch: vouchForOld(g3.secret.signSeed, '22222222-2222-4222-8222-222222222222', 2, g2.pub.signPub, g2.pub.hybridPub) };
    expect([...trustedGenerations(ALI, g3.pub, [other]).keys()]).toEqual([3]);
    // a missing link stops the chain
    expect([...trustedGenerations(ALI, g3.pub, [h1]).keys()]).toEqual([3]);
  });

  it('first generation: nothing older to check', () => {
    const g1 = makeGen(1);
    expect([...trustedGenerations(ALI, g1.pub, []).keys()]).toEqual([1]);
  });
});
