// One error type for everything in the crypto core. Messages never contain
// key material or plaintext, only what went wrong.

export type CryptoErrorCode =
  | 'NOT_READY' // initCrypto() has not finished yet
  | 'BAD_INPUT' // wrong length / type passed in by our own code (a bug)
  | 'BAD_FORMAT' // the bytes are not a Sweet envelope / key
  | 'UNSUPPORTED_VERSION' // a newer (or unknown) format: never guess, refuse
  | 'DECRYPT_FAILED' // wrong key, wrong place (context) or tampered data
  | 'WEAK_PARAMS' // Argon2 settings outside the allowed range
  | 'MEDIA_CORRUPT'; // a locked file was changed, cut, extended, swapped, or is the wrong key/chat/file

export class CryptoError extends Error {
  readonly code: CryptoErrorCode;
  constructor(code: CryptoErrorCode, message: string) {
    super(message);
    this.name = 'CryptoError';
    this.code = code;
  }
}

export function isCryptoError(e: unknown, code?: CryptoErrorCode): e is CryptoError {
  return e instanceof CryptoError && (code === undefined || e.code === code);
}
