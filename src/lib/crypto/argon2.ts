// Argon2id without freezing the screen: the work happens in a Web Worker.
// Falls back to the current thread only where workers don't exist (tests).
import { CryptoError, type CryptoErrorCode } from './errors';
import { encodeArgon2Params, stretchSecret, type Argon2Params } from './kdf';
import { initCrypto } from './sodium';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (k: Uint8Array) => void; reject: (e: unknown) => void }>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./argon2.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<{ id: number; key?: Uint8Array; error?: string }>) => {
      const job = pending.get(ev.data.id);
      if (!job) return;
      pending.delete(ev.data.id);
      if (ev.data.key) job.resolve(ev.data.key);
      else job.reject(new CryptoError((ev.data.error as CryptoErrorCode) ?? 'BAD_INPUT', 'Argon2 failed'));
    };
    worker.onerror = () => {
      // A crashed worker (e.g. out of memory on a very old phone): fail every
      // waiting job cleanly and start a fresh worker next time.
      for (const job of pending.values()) job.reject(new CryptoError('BAD_INPUT', 'Argon2 worker crashed'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

/** Same result as stretchSecret(), but never blocks the screen. */
export async function stretchSecretAsync(secret: string | Uint8Array, params: Argon2Params, length = 32): Promise<Uint8Array> {
  const encoded = encodeArgon2Params(params); // validates the settings first
  const w = getWorker();
  if (!w) {
    await initCrypto();
    return stretchSecret(secret, params, length);
  }
  const id = nextId++;
  const copy = typeof secret === 'string' ? secret : secret.slice(); // the worker wipes its copy
  return new Promise<Uint8Array>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, secret: copy, params: encoded, length });
  });
}
