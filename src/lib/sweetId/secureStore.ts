// Small secrets kept on THIS device, encrypted by a key the app itself can't
// export:
//  - phone app: an AES key inside the security chip (SweetBiometric plugin)
//  - website / desktop: a non-extractable WebCrypto AES key kept in IndexedDB
//    (the browser can use it, but no script can ever read its bytes out)
import { biometricSupported, deleteBiometricKey, unwrapLocalSecret, wrapLocalSecret } from '../native/biometric';
import { fromBase64Url, toBase64Url } from '../crypto';

const NAME_RE = /^[a-z0-9-]{1,40}$/;
const LS_PREFIX = 'sweet_secure_v1:';

function check(name: string) {
  if (!NAME_RE.test(name)) throw new Error('bad secure-store name');
}

// ---- browser backend --------------------------------------------------------

const DB = 'sweet-secure';
const STORE = 'keys';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idbGet(key: string): Promise<CryptoKey | undefined> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result as CryptoKey | undefined);
    r.onerror = () => reject(r.error);
  });
}

async function idbPut(key: string, value: CryptoKey): Promise<void> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put(value, key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await idb();
  return new Promise((resolve) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).delete(key);
    t.oncomplete = () => resolve();
    t.onerror = () => resolve();
  });
}

async function browserKey(name: string, create: boolean): Promise<CryptoKey | null> {
  const existing = await idbGet(name);
  if (existing || !create) return existing ?? null;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await idbPut(name, key);
  return key;
}

// ---- public API ---------------------------------------------------------------

/** Encrypt and keep `data` on this device under `name`. */
export async function storeSecret(name: string, data: Uint8Array): Promise<void> {
  check(name);
  let record: { v: 1; b: 'chip' | 'web'; iv: string; ct: string };
  if (biometricSupported()) {
    const w = await wrapLocalSecret(`sweet.store.${name}`, data);
    record = { v: 1, b: 'chip', iv: toBase64Url(w.iv), ct: toBase64Url(w.ciphertext) };
  } else {
    const key = (await browserKey(name, true))!;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, key, data as BufferSource));
    record = { v: 1, b: 'web', iv: toBase64Url(iv), ct: toBase64Url(ct) };
  }
  localStorage.setItem(LS_PREFIX + name, JSON.stringify(record));
}

export async function loadSecret(name: string): Promise<Uint8Array | null> {
  check(name);
  const raw = localStorage.getItem(LS_PREFIX + name);
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (r.v !== 1) return null;
    if (r.b === 'chip') return await unwrapLocalSecret(`sweet.store.${name}`, fromBase64Url(r.iv), fromBase64Url(r.ct));
    const key = await browserKey(name, false);
    if (!key) return null;
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(r.iv) as BufferSource, additionalData: new TextEncoder().encode(name) },
      key,
      fromBase64Url(r.ct) as BufferSource,
    ));
  } catch {
    return null;
  }
}

/** Delete the secret AND its key (crypto-shred: the old ciphertext is junk forever). */
export async function forgetSecret(name: string): Promise<void> {
  check(name);
  localStorage.removeItem(LS_PREFIX + name);
  try {
    if (biometricSupported()) await deleteBiometricKey(`sweet.store.${name}`);
    else await idbDelete(name);
  } catch {
    /* already gone */
  }
}
