// Encrypted messages, step 3a: the pure key rules (no network, no storage).
//
//   Chat key ("epoch key"): 32 random bytes per chat per period. A new one is
//   made every 24 h (1 h in protective mode), when members change, and on
//   "Refresh keys". Each member gets a copy sealed to their account identity
//   key (quantum-safe). Old ones are kept so new devices can read history.
//
//   Per-message chain: every SENDING DEVICE has its own one-way chain in each
//   epoch, so two people (or two devices) typing at once never clash:
//       chain0 = KDF(epochKey, chat, epoch, device)
//       msgKey(n) = KDF(chain_n, "msg")      chain_{n+1} = KDF(chain_n, "step")
//   Going forwards is free; going backwards is impossible.
//
//   Signatures: each device has its own Ed25519 key, certified once by the
//   account identity key. The device key signs epochs (and, in 3b, messages).
//   Removing a device revokes its key.
//
//   Byte formats + labels: docs/encryption/FORMATS.md ("Chats (Phase 3)").
import { ctx, deriveKey, generateKey, hashParts, sealTo, openSealed, sign, verify, equalBytes, wipe } from '../crypto';
import { CryptoError } from '../crypto/errors';
import { encodeParts, u32be, utf8 } from '../crypto/bytes';
import type { HybridPublicKey, HybridSecretKey } from '../crypto';

/** A chain longer than this starts a new epoch instead (keeps catch-up fast). */
export const CHAIN_LIMIT = 2000;

export const EPOCH_REASONS = ['first', 'time', 'member', 'refresh', 'protective', 'reset'] as const;
export type EpochReason = (typeof EPOCH_REASONS)[number];

/** How long an epoch key is used before a fresh one is made. */
export const EPOCH_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const PROTECTIVE_EPOCH_LIFETIME_MS = 60 * 60 * 1000;
/** "Refresh keys" button: once per hour per chat (owner, 2026-11-20). */
export const REFRESH_COOLDOWN_MS = 60 * 60 * 1000;
/** "Reset my keys" button: once per 72 hours (owner, 2026-11-20). */
export const RESET_COOLDOWN_MS = 72 * 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function needId(v: string, what: string): Uint8Array {
  if (typeof v !== 'string' || v.length < 1 || v.length > 128) throw new CryptoError('BAD_INPUT', `Bad ${what}`);
  return utf8(v);
}
function needUuid(v: string, what: string): Uint8Array {
  if (!UUID_RE.test(v)) throw new CryptoError('BAD_INPUT', `Bad ${what}`);
  return utf8(v);
}
function needEpoch(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 1 || n > 0x7fffffff) throw new CryptoError('BAD_INPUT', 'Bad epoch');
  return u32be(n);
}
function needIndex(n: number): void {
  if (!Number.isInteger(n) || n < 0 || n >= CHAIN_LIMIT) throw new CryptoError('BAD_INPUT', 'Bad chain index');
}

// ---- device keys -------------------------------------------------------------

/** What the account identity key signs to vouch for one device's signing key (the account id is bound by the context). */
function deviceCertMessage(deviceId: string, devicePub: Uint8Array): Uint8Array {
  if (!(devicePub instanceof Uint8Array) || devicePub.length !== 32) throw new CryptoError('BAD_INPUT', 'Bad device key');
  return encodeParts(needUuid(deviceId, 'device id'), devicePub);
}

export function certifyDevice(identitySeed: Uint8Array, userId: string, deviceId: string, devicePub: Uint8Array): Uint8Array {
  needUuid(userId, 'user id');
  return sign(identitySeed, ctx('device.cert', userId), deviceCertMessage(deviceId, devicePub));
}

export function verifyDeviceCert(identitySignPub: Uint8Array, userId: string, deviceId: string, devicePub: Uint8Array, cert: Uint8Array): boolean {
  try {
    needUuid(userId, 'user id');
    return verify(identitySignPub, ctx('device.cert', userId), deviceCertMessage(deviceId, devicePub), cert);
  } catch {
    return false;
  }
}

// ---- epochs ------------------------------------------------------------------

export interface EpochStatement {
  chatId: string;
  epoch: number;
  reason: EpochReason;
  createdBy: string; // user id
  deviceId: string; // the creating device (its key signs the statement)
  commit: Uint8Array; // keyCommit(chatId, epoch, key)
  members: string[]; // user ids that got a copy
}

export function newEpochKey(): Uint8Array {
  return generateKey();
}

/** A one-way fingerprint of the epoch key. Lets every member check that the
 * copy they opened is the key the creator really signed for (so a server
 * can't swap in a key it knows). Reveals nothing about the key. */
export function keyCommit(chatId: string, epoch: number, key: Uint8Array): Uint8Array {
  if (!(key instanceof Uint8Array) || key.length !== 32) throw new CryptoError('BAD_INPUT', 'Bad key');
  return hashParts('chat.key-commit', needId(chatId, 'chat id'), needEpoch(epoch), key);
}

function statementBytes(s: EpochStatement): Uint8Array {
  if (!EPOCH_REASONS.includes(s.reason)) throw new CryptoError('BAD_INPUT', 'Bad reason');
  if (!(s.commit instanceof Uint8Array) || s.commit.length !== 32) throw new CryptoError('BAD_INPUT', 'Bad commit');
  if (!Array.isArray(s.members) || s.members.length < 1 || s.members.length > 256) throw new CryptoError('BAD_INPUT', 'Bad members');
  const members = [...new Set(s.members)].sort();
  if (members.length !== s.members.length) throw new CryptoError('BAD_INPUT', 'Duplicate member');
  if (!members.includes(s.createdBy)) throw new CryptoError('BAD_INPUT', 'Creator must be a member');
  return encodeParts(
    needId(s.chatId, 'chat id'),
    needEpoch(s.epoch),
    utf8(s.reason),
    needUuid(s.createdBy, 'user id'),
    needUuid(s.deviceId, 'device id'),
    s.commit,
    ...members.map((m) => needUuid(m, 'member id')),
  );
}

export function signEpoch(deviceSeed: Uint8Array, s: EpochStatement): Uint8Array {
  return sign(deviceSeed, ctx('chat.epoch', s.chatId), statementBytes(s));
}

export function verifyEpoch(devicePub: Uint8Array, s: EpochStatement, sig: Uint8Array): boolean {
  try {
    return verify(devicePub, ctx('chat.epoch', s.chatId), statementBytes(s), sig);
  } catch {
    return false;
  }
}

/** The epoch key sealed for one member (quantum-safe, ~1.2 KB). */
export function sealEpochKeyFor(memberPub: HybridPublicKey, chatId: string, epoch: number, memberId: string, key: Uint8Array): Uint8Array {
  needEpoch(epoch);
  needUuid(memberId, 'member id');
  return sealTo(memberPub, key, ctx('chat.key', chatId, epoch, memberId));
}

/** Opens my copy and checks it against the signed commit. Throws if it doesn't match. */
export function openEpochKeyCopy(mySecret: HybridSecretKey, chatId: string, epoch: number, myId: string, sealed: Uint8Array, commit: Uint8Array): Uint8Array {
  const key = openSealed(mySecret, sealed, ctx('chat.key', chatId, epoch, myId));
  if (key.length !== 32 || !equalBytes(keyCommit(chatId, epoch, key), commit)) {
    wipe(key);
    throw new CryptoError('DECRYPT_FAILED', 'Chat key does not match its signed commit');
  }
  return key;
}

// ---- per-message chain -------------------------------------------------------

export function chainStart(epochKey: Uint8Array, chatId: string, epoch: number, deviceId: string): Uint8Array {
  return deriveKey(epochKey, 'chat-chain', [needId(chatId, 'chat id'), needEpoch(epoch), needUuid(deviceId, 'device id')]);
}

/** One step forward. The caller should wipe the old step. */
export function chainStep(chain: Uint8Array): Uint8Array {
  return deriveKey(chain, 'chat-step');
}

export function chainMessageKey(chain: Uint8Array): Uint8Array {
  return deriveKey(chain, 'chat-msg');
}

/** The key for message n of one device's chain (reading). Every step on the
 * way is wiped; only the returned key is left for the caller to wipe. */
export function messageKeyAt(epochKey: Uint8Array, chatId: string, epoch: number, deviceId: string, n: number): Uint8Array {
  needIndex(n);
  let chain = chainStart(epochKey, chatId, epoch, deviceId);
  for (let i = 0; i < n; i++) {
    const next = chainStep(chain);
    wipe(chain);
    chain = next;
  }
  const key = chainMessageKey(chain);
  wipe(chain);
  return key;
}

/** A sending chain. Holds ONLY the current step (never the epoch key), so a
 * copy taken from memory can't read earlier messages. */
export class SendChain {
  private chain: Uint8Array | null;
  private n: number;

  /** Starts at step `from` (the next unused index for this device). The epoch
   * key is not kept: the caller wipes it after this returns. */
  constructor(epochKey: Uint8Array, readonly chatId: string, readonly epoch: number, readonly deviceId: string, from = 0) {
    needIndex(from);
    let chain = chainStart(epochKey, chatId, epoch, deviceId);
    for (let i = 0; i < from; i++) {
      const next = chainStep(chain);
      wipe(chain);
      chain = next;
    }
    this.chain = chain;
    this.n = from;
  }

  /** Index the next message will use. */
  get nextIndex(): number {
    return this.n;
  }

  /** true when this chain is used up and a new epoch is needed. */
  get exhausted(): boolean {
    return this.chain === null || this.n >= CHAIN_LIMIT;
  }

  /** The key for the next message; the chain moves forward and forgets it. */
  next(): { n: number; key: Uint8Array } {
    if (!this.chain || this.n >= CHAIN_LIMIT) throw new CryptoError('BAD_INPUT', 'Chain used up');
    const key = chainMessageKey(this.chain);
    const next = chainStep(this.chain);
    wipe(this.chain);
    this.chain = next;
    return { n: this.n++, key };
  }

  /** Wipes the chain from memory (background, App Lock, log out). */
  destroy(): void {
    wipe(this.chain);
    this.chain = null;
  }
}

// ---- when is a fresh key due ----------------------------------------------------

export interface EpochInfo {
  epoch: number;
  createdAt: number; // ms
  members: string[];
}

/** Why a new epoch is needed before sending, or null if the current one is fine. */
export function epochNeeded(
  current: EpochInfo | null,
  members: string[],
  now: number,
  opts: { protective?: boolean; chainUsedUp?: boolean; resetAt?: number | null } = {},
): EpochReason | null {
  if (!current) return 'first';
  const a = [...new Set(members)].sort().join(',');
  const b = [...new Set(current.members)].sort().join(',');
  if (a !== b) return 'member';
  // "Reset my keys" (3e-e): every chat key made before my reset is replaced on my next send.
  if (opts.resetAt && current.createdAt < opts.resetAt) return 'reset';
  const life = opts.protective ? PROTECTIVE_EPOCH_LIFETIME_MS : EPOCH_LIFETIME_MS;
  // Protective (rooted phone) keys are saved as plain `time` too: the reason is
  // visible to the server and the other members, and must not reveal a rooted
  // phone (owner, Q-3e-d-4). `protective` stays a valid reason for old rows only.
  if (now - current.createdAt >= life) return 'time';
  if (opts.chainUsedUp) return 'time';
  return null;
}

/** ms left before a cooldown button works again (0 = ready). */
export function cooldownLeft(lastUsed: number | null, cooldownMs: number, now: number): number {
  if (!lastUsed) return 0;
  return Math.max(0, lastUsed + cooldownMs - now);
}
