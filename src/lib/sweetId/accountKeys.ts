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
  initCrypto,
  newArgon2Params,
  openData,
  sealData,
  toBase64Url,
  fromBase64Url,
  wipe,
} from '../crypto';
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

/** The identity secret keys, opened with the ARK. */
export function openIdentitySecrets(userId: string, ark: Uint8Array, identitySecrets: string) {
  const idKey = deriveKey(ark, 'identity-secrets');
  try {
    const s = openData(idKey, fromBase64Url(identitySecrets), ctx('identity.secrets', userId));
    return { signSeed: s.slice(0, 32), hybrid: decodeHybridSecretKey(s.slice(32)) };
  } finally {
    wipe(idKey);
  }
}

/** Self-check after activation: the ARK on this phone really opens the
 * server copy's identity secrets. Catches a broken save before the user
 * relies on it. */
export async function verifyArk(userId: string, ark: Uint8Array, identitySecrets: string): Promise<boolean> {
  await initCrypto();
  const idKey = deriveKey(ark, 'identity-secrets');
  try {
    const s = openData(idKey, fromBase64Url(identitySecrets), ctx('identity.secrets', userId));
    wipe(s);
    return true;
  } catch {
    return false;
  } finally {
    wipe(idKey);
  }
}
