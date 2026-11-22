// Runs Argon2id off the main thread so the screen never freezes while a
// password / Candy Key is being stretched (performance rule: low-end phones
// must never lock up). Used through stretchSecretAsync() in argon2.ts.
import { initCrypto } from './sodium';
import { decodeArgon2Params, stretchSecret } from './kdf';
import { wipe } from './bytes';

interface Job {
  id: number;
  secret: string | Uint8Array;
  params: Uint8Array; // encodeArgon2Params()
  length: number;
}

self.onmessage = async (ev: MessageEvent<Job>) => {
  const { id, secret, params, length } = ev.data;
  try {
    await initCrypto();
    const key = stretchSecret(secret, decodeArgon2Params(params), length);
    if (secret instanceof Uint8Array) wipe(secret);
    (self as unknown as Worker).postMessage({ id, key }, [key.buffer]);
  } catch (e) {
    const code = (e as { code?: string })?.code ?? 'WORKER_ERROR';
    (self as unknown as Worker).postMessage({ id, error: code });
  }
};
