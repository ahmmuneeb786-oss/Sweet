// Loads libsodium (audited C library compiled to WebAssembly) only when the
// crypto core is first needed, so it never slows the first screen down.
import { CryptoError } from './errors';

type SodiumApi = typeof import('libsodium-wrappers-sumo').default;

let api: SodiumApi | null = null;
let loading: Promise<void> | null = null;

/** Call (and await) once before using anything else in the crypto core.
 * Safe to call many times; later calls reuse the first load. */
export function initCrypto(): Promise<void> {
  if (!loading) {
    loading = import('libsodium-wrappers-sumo')
      .then(async (mod) => {
        const s = (mod.default ?? mod) as SodiumApi;
        await s.ready;
        api = s;
      })
      .catch((e) => {
        loading = null; // allow a retry, e.g. after a network hiccup on the website
        throw e;
      });
  }
  return loading;
}

export function isCryptoReady(): boolean {
  return api !== null;
}

/** The loaded library. Throws NOT_READY if initCrypto() hasn't finished. */
export function sodium(): SodiumApi {
  if (!api) throw new CryptoError('NOT_READY', 'Crypto core not loaded: await initCrypto() first');
  return api;
}

/** Cryptographically secure random bytes (from the operating system). */
export function randomBytes(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 1 || n > 65536) throw new CryptoError('BAD_INPUT', 'Bad random length');
  return sodium().randombytes_buf(n);
}
