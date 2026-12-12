// The account's key tree, created once at activation (on the first phone).
//
//   ARK (master key, 32 random bytes)
//    ├─ identity signing key (Ed25519) + sealing key (X25519 + ML-KEM-768)
//    │    public halves -> server; secret halves -> server, locked by the ARK
//    └─ later phases derive profile / personal / chat keys from it
//
//   Locks on the ARK:
//    - this phone: wrapped by a chip-held AES key, stored locally
//    - server: sealed with the Candy Key's lock key
import {
  ctx,
  deriveKey,
  encodeArgon2Params,
  encodeHybridPublicKey,
  encodeHybridSecretKey,
  decodeHybridSecretKey,
  generateHybridKeyPair,
  generateKey,
  generateSigningKeyPair,
  hybridPublicFromSecret,
  initCrypto,
  newArgon2Params,
  openData,
  sealData,
  signingKeyPairFromSeed,
  toBase64Url,
  fromBase64Url,
  wipe,
  type HybridSecretKey,
} from '../crypto';
import { decodeIdentitySecretsV2, encodeIdentitySecretsV2, vouchForOld, wipeGens, type IdentityGen } from '../e2e/identityGen';
import { candyKeys } from './candyKey';
import { unwrapLocalSecret } from '../native/biometric';
import { forgetSecret, loadSecret, storeSecret } from './secureStore';

export interface ActivationPayload {
  candyKeyParams: string;
  candyKeyLock: string;
  candyKeyVerifier: string; // the Candy Key's login key; the server stores only a keyed hash of it
  identitySignPub: string;
  identityHybridPub: string;
  identitySecrets: string;
}

export async function createAccountKeys(userId: string, candyWords: string[]): Promise<{ ark: Uint8Array; payload: ActivationPayload }> {
  await initCrypto();
  const ark = generateKey();
  const signing = generateSigningKeyPair();
  const hybrid = generateHybridKeyPair();
  const params = newArgon2Params('standard');
  const candy = await candyKeys(candyWords, params);
  const idKey = deriveKey(ark, 'identity-secrets');
  try {
    const secrets = new Uint8Array(32 + 99);
    secrets.set(signing.seed, 0);
    secrets.set(encodeHybridSecretKey(hybrid.secretKey), 32);
    const payload: ActivationPayload = {
      candyKeyParams: toBase64Url(encodeArgon2Params(params)),
      candyKeyLock: toBase64Url(sealData(candy.lockKey, ark, ctx('ark.candy-lock', userId))),
      candyKeyVerifier: toBase64Url(candy.loginKey),
      identitySignPub: toBase64Url(signing.publicKey),
      identityHybridPub: toBase64Url(encodeHybridPublicKey(hybrid.publicKey)),
      identitySecrets: toBase64Url(sealData(idKey, secrets, ctx('identity.secrets', userId))),
    };
    wipe(secrets);
    return { ark, payload };
  } finally {
    wipe(candy.lockKey, candy.loginKey, idKey, signing.seed, hybrid.secretKey.x25519, hybrid.secretKey.mlkemSeed);
  }
}

// ---- keeping the ARK on this device ------------------------------------------
// Phone: chip-held AES key. Website/desktop: non-extractable browser key.

const LEGACY_ARK_STORE = 'sweet_id_ark_v1:'; // first 2c test builds
const arkName = (userId: string) => `ark-${userId}`;

export async function saveArkOnDevice(userId: string, ark: Uint8Array): Promise<void> {
  await storeSecret(arkName(userId), ark);
}

export async function loadArkFromDevice(userId: string): Promise<Uint8Array | null> {
  const ark = await loadSecret(arkName(userId));
  if (ark) return ark;
  const raw = localStorage.getItem(LEGACY_ARK_STORE + userId);
  if (!raw) return null;
  try {
    const { v, iv, ct } = JSON.parse(raw);
    if (v !== 1) return null;
    const old = await unwrapLocalSecret(`sweet.ark.${userId}`, fromBase64Url(iv), fromBase64Url(ct));
    await saveArkOnDevice(userId, old); // move to the current format
    localStorage.removeItem(LEGACY_ARK_STORE + userId);
    return old;
  } catch {
    return null;
  }
}

/** Removes this device's copy of the ARK and the key that locked it. */
export async function forgetArkOnDevice(userId: string): Promise<void> {
  await forgetSecret(arkName(userId));
  localStorage.removeItem(LEGACY_ARK_STORE + userId);
}

export interface OpenedIdentity {
  /** current generation (1 until the first "Reset my keys") */
  generation: number;
  signSeed: Uint8Array;
  hybrid: HybridSecretKey;
  /** every generation, newest first (index 0 = the current one) */
  all: IdentityGen[];
}

/** The identity secret keys, opened with the ARK. v2 (after a reset, 3e-e) holds
 * every generation; v1 (activation) holds generation 1 only. */
export function openIdentitySecrets(userId: string, ark: Uint8Array, identitySecrets: string): OpenedIdentity {
  const idKey = deriveKey(ark, 'identity-secrets');
  const env = fromBase64Url(identitySecrets);
  try {
    let all: IdentityGen[];
    try {
      const s = openData(idKey, env, ctx('identity.secrets.v2', userId));
      try {
        all = decodeIdentitySecretsV2(s);
      } finally {
        wipe(s);
      }
    } catch {
      const s = openData(idKey, env, ctx('identity.secrets', userId)); // v1
      all = [{ generation: 1, signSeed: s.slice(0, 32), hybrid: decodeHybridSecretKey(s.slice(32)) }];
      wipe(s);
    }
    return { generation: all[0].generation, signSeed: all[0].signSeed, hybrid: all[0].hybrid, all };
  } finally {
    wipe(idKey);
  }
}

/** Self-check: the ARK really opens these identity secrets (v1 or v2). Catches
 * a broken save before the user relies on it. */
export async function verifyArk(userId: string, ark: Uint8Array, identitySecrets: string): Promise<boolean> {
  await initCrypto();
  try {
    wipeGens(openIdentitySecrets(userId, ark, identitySecrets).all);
    return true;
  } catch {
    return false;
  }
}

// ---- Reset my keys (3e-e) ------------------------------------------------------------

export interface ResetPayload {
  identitySignPub: string;
  identityHybridPub: string;
  identitySecrets: string; // v2, sealed with the NEW ark
  vouch: string; // the new identity vouches for the retiring generation's public keys
  candyKeyParams: string;
  candyKeyLock: string;
  candyKeyVerifier: string;
}

/** Makes everything a reset needs: a new ARK, new identity keys (next
 * generation, with all old generations kept inside), a new Candy Key lock.
 * `old` = the currently opened identity (the caller still owns and wipes it).
 * The CALLER must wipe the returned ark. */
export async function createResetKeys(userId: string, old: OpenedIdentity, candyWords: string[]): Promise<{ ark: Uint8Array; generation: number; payload: ResetPayload }> {
  await initCrypto();
  const ark = generateKey();
  const signing = generateSigningKeyPair();
  const hybrid = generateHybridKeyPair();
  const params = newArgon2Params('standard');
  const candy = await candyKeys(candyWords, params);
  const idKey = deriveKey(ark, 'identity-secrets');
  const generation = old.generation + 1;
  let secrets: Uint8Array | null = null;
  try {
    secrets = encodeIdentitySecretsV2([{ generation, signSeed: signing.seed, hybrid: hybrid.secretKey }, ...old.all]);
    const oldSignPub = signingKeyPairFromSeed(old.signSeed).publicKey;
    const oldHybridPub = encodeHybridPublicKey(hybridPublicFromSecret(old.hybrid));
    const payload: ResetPayload = {
      identitySignPub: toBase64Url(signing.publicKey),
      identityHybridPub: toBase64Url(encodeHybridPublicKey(hybrid.publicKey)),
      identitySecrets: toBase64Url(sealData(idKey, secrets, ctx('identity.secrets.v2', userId))),
      vouch: toBase64Url(vouchForOld(signing.seed, userId, old.generation, oldSignPub, oldHybridPub)),
      candyKeyParams: toBase64Url(encodeArgon2Params(params)),
      candyKeyLock: toBase64Url(sealData(candy.lockKey, ark, ctx('ark.candy-lock', userId))),
      candyKeyVerifier: toBase64Url(candy.loginKey),
    };
    // Prove the new ARK opens what we're about to store, before anything is sent.
    if (!(await verifyArk(userId, ark, payload.identitySecrets))) throw new Error('reset keys did not verify');
    return { ark, generation, payload };
  } catch (e) {
    wipe(ark);
    throw e;
  } finally {
    if (secrets) wipe(secrets);
    wipe(candy.lockKey, candy.loginKey, idKey, signing.seed, hybrid.secretKey.x25519, hybrid.secretKey.mlkemSeed);
  }
}

// A reset saves the NEW ark under this name BEFORE asking the server, so a crash
// or lost connection between "server switched" and "phone saved" can't lock the
// phone out (settlePendingArk fixes it on the next open). The new Candy Key is
// the second safety net.
// secureStore names are at most 40 characters ([a-z0-9-]): "arkp-" + the user id
// without dashes = 37. (A 48-character name broke the first reset test, 2026-11-27.)
export const pendingArkName = (userId: string) => `arkp-${userId.replace(/-/g, '')}`;

export async function holdPendingArk(userId: string, ark: Uint8Array): Promise<void> {
  await storeSecret(pendingArkName(userId), ark);
}

export async function dropPendingArk(userId: string): Promise<void> {
  await forgetSecret(pendingArkName(userId));
}

/** On app open: if a reset was cut short, use whichever ARK opens the server's
 * identity secrets now. Returns true if the pending ARK became the real one. */
export async function settlePendingArk(userId: string, serverSecrets: string): Promise<boolean> {
  const pending = await loadSecret(pendingArkName(userId));
  if (!pending) return false;
  try {
    if (await verifyArk(userId, pending, serverSecrets)) {
      await saveArkOnDevice(userId, pending);
      await dropPendingArk(userId);
      return true;
    }
    const current = await loadArkFromDevice(userId);
    const currentOk = current ? await verifyArk(userId, current, serverSecrets) : false;
    if (current) wipe(current);
    if (currentOk) await dropPendingArk(userId); // the reset never reached the server
    return false;
  } finally {
    wipe(pending);
  }
}
