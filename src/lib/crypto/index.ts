// Sweet crypto core (encryption Phase 1).
//
// The "lock factory": locking/unlocking data, keys, signatures. Nothing in the
// app uses it yet; later phases build Sweet ID, messages, media and profiles
// on top of it. Only audited algorithms are used (libsodium + ML-KEM); Sweet's
// own part is how they are combined and where keys live.
//
//   await initCrypto();                       // once, loads libsodium lazily
//   const key = generateKey();
//   const where = ctx('msg.body', chatId, messageId);
//   const junk = sealData(key, 'hi 🍬', where);
//   openDataText(key, junk, where);           // 'hi 🍬'
//
// Byte formats: docs/encryption/FORMATS.md. Never change an existing format;
// add a new version and keep reading the old one.

export { CryptoError, isCryptoError, type CryptoErrorCode } from './errors';
export { initCrypto, isCryptoReady, randomBytes } from './sodium';
export {
  utf8,
  fromUtf8,
  toBase64Url,
  fromBase64Url,
  toHex,
  fromHex,
  equalBytes,
  wipe,
} from './bytes';
export { ctx, type Ctx } from './context';
export { generateKey, KEY_BYTES } from './aead';
export {
  lockFile,
  unlockFile,
  newFileKey,
  MAX_MEDIA_BYTES,
  PIECE_BYTES,
  MEDIA_HEADER_BYTES,
  type MediaOptions,
  type LockedMedia,
} from './media';
export { padme, paddedPlainSize, MIN_PADDED_BYTES } from './padme';
export { sealData, openData, openDataText, readEnvelopeHeader, type EnvelopeHeader } from './envelope';
export {
  deriveKey,
  hashParts,
  newArgon2Params,
  stretchSecret,
  encodeArgon2Params,
  decodeArgon2Params,
  ARGON2_LIMITS,
  type Argon2Params,
  type Argon2Profile,
} from './kdf';
export {
  generateSigningKeyPair,
  signingKeyPairFromSeed,
  sign,
  verify,
  type SigningKeyPair,
} from './sign';
export {
  generateHybridKeyPair,
  hybridPublicFromSecret,
  encodeHybridPublicKey,
  decodeHybridPublicKey,
  encodeHybridSecretKey,
  decodeHybridSecretKey,
  sealTo,
  openSealed,
  type HybridPublicKey,
  type HybridSecretKey,
  type HybridKeyPair,
} from './hybrid';
export { stretchSecretAsync } from './argon2';
export { derToRawP256, verifyP256 } from './ecdsa';
