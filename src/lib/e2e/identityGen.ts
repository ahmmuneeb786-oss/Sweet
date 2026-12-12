// "Reset my keys" (3e-e): account key GENERATIONS. Pure rules, no network,
// no storage (tested in identityGen.test.ts). Plan: PHASE3_PLAN §15.6.
//
// A reset gives the account new identity keys (generation N+1) and a new ARK.
// Old generations are KEPT, so history stays readable and verifiable:
//   - their SECRETS travel inside the new identity secrets (format v2 below),
//     locked by the new ARK (a thief who already had them gains nothing new);
//   - their PUBLIC keys stay on the server as history, each one vouched for by
//     the generation that replaced it. Readers trust an old generation only
//     through that chain, starting from the CURRENT keys (which the reader
//     pins / Candy-checks), so a hacked server can't slip in a fake "old" key
//     and forge old messages with it.
//
// Byte formats: docs/encryption/FORMATS.md ("Reset my keys").
import { ctx, decodeHybridSecretKey, encodeHybridSecretKey, sign, verify, wipe, type HybridSecretKey } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { encodeParts, u32be } from '../crypto/bytes';

export const MAX_GENERATIONS = 64;
const V2 = 0x02;
const SIGN_SEED = 32;
const HYBRID_SECRET = 99;
const ENTRY = 4 + SIGN_SEED + HYBRID_SECRET;

export interface IdentityGen {
  generation: number;
  signSeed: Uint8Array;
  hybrid: HybridSecretKey;
}

function needGen(g: number): void {
  if (!Number.isInteger(g) || g < 1 || g > 0x7fffffff) throw new CryptoError('BAD_INPUT', 'Bad generation');
}

/** v2 identity secrets: [0x02][count] then count × ([u32be generation][32 sign seed][99 hybrid secret]),
 * NEWEST FIRST, generations strictly decreasing. The first entry is the current identity. */
export function encodeIdentitySecretsV2(gens: IdentityGen[]): Uint8Array {
  if (gens.length < 1 || gens.length > MAX_GENERATIONS) throw new CryptoError('BAD_INPUT', 'Bad generation count');
  const out = new Uint8Array(2 + gens.length * ENTRY);
  out[0] = V2;
  out[1] = gens.length;
  let last = Infinity;
  gens.forEach((g, i) => {
    needGen(g.generation);
    if (g.generation >= last) throw new CryptoError('BAD_INPUT', 'Generations must go down');
    last = g.generation;
    if (g.signSeed.length !== SIGN_SEED) throw new CryptoError('BAD_INPUT', 'Bad signing seed');
    const o = 2 + i * ENTRY;
    out.set(u32be(g.generation), o);
    out.set(g.signSeed, o + 4);
    out.set(encodeHybridSecretKey(g.hybrid), o + 4 + SIGN_SEED);
  });
  return out;
}

export function decodeIdentitySecretsV2(b: Uint8Array): IdentityGen[] {
  if (b.length < 2 || b[0] !== V2 || b[1] < 1 || b[1] > MAX_GENERATIONS || b.length !== 2 + b[1] * ENTRY) {
    throw new CryptoError('BAD_FORMAT', 'Bad identity secrets');
  }
  const out: IdentityGen[] = [];
  let last = Infinity;
  for (let i = 0; i < b[1]; i++) {
    const o = 2 + i * ENTRY;
    const generation = ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
    needGen(generation);
    if (generation >= last) throw new CryptoError('BAD_FORMAT', 'Generations must go down');
    last = generation;
    out.push({ generation, signSeed: b.slice(o + 4, o + 4 + SIGN_SEED), hybrid: decodeHybridSecretKey(b.slice(o + 4 + SIGN_SEED, o + ENTRY)) });
  }
  return out;
}

export function wipeGens(gens: IdentityGen[]): void {
  for (const g of gens) wipe(g.signSeed, g.hybrid.x25519, g.hybrid.mlkemSeed);
}

// ---- history: each old generation vouched for by the one that replaced it ----------------

function historyMessage(generation: number, signPub: Uint8Array, hybridPub: Uint8Array): Uint8Array {
  needGen(generation);
  return encodeParts(u32be(generation), signPub, hybridPub);
}

/** Signed by generation g+1's identity key: "generation g of this account had these public keys". */
export function vouchForOld(newerSignSeed: Uint8Array, userId: string, generation: number, signPub: Uint8Array, hybridPub: Uint8Array): Uint8Array {
  return sign(newerSignSeed, ctx('id.history', userId), historyMessage(generation, signPub, hybridPub));
}

export interface PublicGen {
  generation: number;
  signPub: Uint8Array;
  hybridPub: Uint8Array; // encoded hybrid public key
}

export interface HistoryRow extends PublicGen {
  vouch: Uint8Array; // signed by generation + 1
}

/** The generations a reader may trust: the current one, then each older one only
 * while the chain of vouches holds (stops at the first missing or bad link). */
export function trustedGenerations(userId: string, current: PublicGen, history: HistoryRow[]): Map<number, PublicGen> {
  const out = new Map<number, PublicGen>([[current.generation, current]]);
  const byGen = new Map(history.map((h) => [h.generation, h]));
  let newer = current;
  for (let g = current.generation - 1; g >= 1; g--) {
    const h = byGen.get(g);
    if (!h) break;
    let ok = false;
    try {
      ok = verify(newer.signPub, ctx('id.history', userId), historyMessage(g, h.signPub, h.hybridPub), h.vouch);
    } catch {
      ok = false;
    }
    if (!ok) break;
    const pub: PublicGen = { generation: g, signPub: h.signPub, hybridPub: h.hybridPub };
    out.set(g, pub);
    newer = pub;
  }
  return out;
}

/** What the reset sends about the generation being retired. */
export function retireStatement(userId: string, newSignSeed: Uint8Array, old: PublicGen): { generation: number; vouch: Uint8Array } {
  return { generation: old.generation, vouch: vouchForOld(newSignSeed, userId, old.generation, old.signPub, old.hybridPub) };
}

