// Checking signatures made by the phone's chip (EC P-256 / ECDSA-SHA256).
// The chip outputs DER-encoded signatures; WebCrypto wants raw r||s (64 bytes).
// The sweet-id edge function will use the same logic to verify logins.
import { CryptoError } from './errors';

/** DER ECDSA signature -> raw 64-byte r||s. Strict: rejects anything that
 * isn't a minimal, well-formed P-256 signature. */
export function derToRawP256(der: Uint8Array): Uint8Array {
  const bad = () => new CryptoError('BAD_FORMAT', 'Bad ECDSA signature');
  if (!(der instanceof Uint8Array) || der.length < 8 || der.length > 72) throw bad();
  if (der[0] !== 0x30 || der[1] !== der.length - 2) throw bad();
  let off = 2;
  const out = new Uint8Array(64);
  for (let part = 0; part < 2; part++) {
    if (der[off] !== 0x02) throw bad();
    const len = der[off + 1];
    off += 2;
    if (len < 1 || len > 33 || off + len > der.length) throw bad();
    let int = der.subarray(off, off + len);
    off += len;
    if (int[0] & 0x80) throw bad(); // negative
    if (int.length > 1 && int[0] === 0 && !(int[1] & 0x80)) throw bad(); // not minimal
    if (int[0] === 0 && int.length > 1) int = int.subarray(1);
    if (int.length > 32) throw bad();
    out.set(int, part * 32 + (32 - int.length));
  }
  if (off !== der.length) throw bad();
  return out;
}

/** true only for a genuine chip signature over `data`. Never throws for a
 * bad signature; throws BAD_INPUT for a public key that can't be imported. */
export async function verifyP256(spkiPublicKey: Uint8Array, data: Uint8Array, derSignature: Uint8Array): Promise<boolean> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey('spki', spkiPublicKey as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  } catch {
    throw new CryptoError('BAD_INPUT', 'Bad P-256 public key');
  }
  let raw: Uint8Array;
  try {
    raw = derToRawP256(derSignature);
  } catch {
    return false;
  }
  try {
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw as BufferSource, data as BufferSource);
  } catch {
    return false;
  }
}
