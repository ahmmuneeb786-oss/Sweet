// Encrypted messages, step 3a: the keyring (talks to the server, uses storage).
// The pure rules are in keys.ts; this file only fetches, checks and stores.
//
// Memory rule (PHASE3_PLAN §7): secrets are opened right before use and wiped
// right after. The only long-lived secrets are the send chains (keys.ts
// SendChain), and wipeAllKeys() clears those on background / App Lock / log out.
import { supabase } from '../supabase';
import {
  decodeHybridPublicKey,
  fromBase64Url,
  generateSigningKeyPair,
  initCrypto,
  signingKeyPairFromSeed,
  toBase64Url,
  wipe,
  hybridPublicFromSecret,
  type HybridPublicKey,
} from '../crypto';
import { equalBytes } from '../crypto/bytes';
import { openBundle, sealBundle, type BundleEntry } from './keyBundle';
import { keyTtl, protectiveMode } from './protective';
import { loadArkFromDevice, openIdentitySecrets, type OpenedIdentity } from '../sweetId/accountKeys';
import { trustedGenerations, wipeGens, type HistoryRow } from './identityGen';
import { deviceRecordForUser } from '../sweetId/device';
import { loadSecret, storeSecret } from '../sweetId/secureStore';
import {
  certifyDevice,
  keyCommit,
  newEpochKey,
  openEpochKeyCopy,
  sealEpochKeyFor,
  signEpoch,
  verifyDeviceCert,
  verifyEpoch,
  type EpochReason,
  type EpochStatement,
  type SendChain,
} from './keys';
import { checkPins, keyFingerprint, loadPins, savePins } from './pins';

export type E2eErrorCode =
  | 'no_ark' // this device has no master key (not activated / signed out)
  | 'no_device' // this device isn't registered for the account
  | 'device_key_lost' // the server has a key for this device but the device lost it
  | 'member_not_ready' // someone in the chat hasn't activated (no keys yet)
  | 'bad_epoch' // a chat key failed its signature / commit check
  | 'race' // another phone made the same chat key first: open that one instead
  | 'cooldown' // Refresh keys used too recently
  | 'server';

export class E2eError extends Error {
  constructor(readonly code: E2eErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'E2eError';
  }
}

// ---- my identity ------------------------------------------------------------------

const idSecretsKey = (userId: string) => `sweet.e2e.idsec.${userId}`;

/** My identity secrets, opened with the ARK. The CALLER must wipe them
 * (wipeIdentity) as soon as it's done. */
export async function openMyIdentity(userId: string): Promise<OpenedIdentity> {
  await initCrypto();
  const ark = await loadArkFromDevice(userId);
  if (!ark) throw new E2eError('no_ark');
  try {
    // Locked by the ARK, so keeping a copy locally is safe and saves a round trip.
    let locked = localStorage.getItem(idSecretsKey(userId));
    if (!locked) {
      const { data, error } = await supabase.rpc('e2e_my_identity');
      if (error || typeof data !== 'string') throw new E2eError('server', error?.message);
      locked = data;
      try {
        localStorage.setItem(idSecretsKey(userId), locked);
      } catch {
        /* fine: fetched again next time */
      }
    }
    return openIdentitySecrets(userId, ark, locked);
  } finally {
    wipe(ark);
  }
}

export function wipeIdentity(id: OpenedIdentity) {
  wipeGens(id.all); // all[0] is the current generation
}

/** After "Reset my keys" (3e-e): this phone continues with the new locked identity
 * and a new device id, so its next send registers a fresh device key. */
export function rememberResetIdentity(userId: string, lockedSecrets: string): void {
  try {
    localStorage.setItem(idSecretsKey(userId), lockedSecrets);
    localStorage.removeItem(devMetaKey(userId));
  } catch {
    /* fetched again from the server next time */
  }
}

/** Forget the locally cached identity (it is fetched again from the server). */
export function forgetCachedIdentity(userId: string): void {
  try {
    localStorage.removeItem(idSecretsKey(userId));
  } catch {
    /* nothing cached */
  }
}

// ---- this device's signing key -------------------------------------------------------

const devSecretName = (userId: string) => `dev-${userId}`; // secureStore: chip-locked on phones
const devMetaKey = (userId: string) => `sweet.e2e.devkey.${userId}`;

interface DevMeta {
  deviceId: string;
  signPub: string;
  registered: boolean;
}

function readDevMeta(userId: string): DevMeta | null {
  try {
    const m = JSON.parse(localStorage.getItem(devMetaKey(userId)) ?? 'null');
    return m && typeof m.deviceId === 'string' ? m : null;
  } catch {
    return null;
  }
}

/** This device's signing key (made + registered the first time). The caller
 * must wipe `seed` after signing. */
export async function deviceSigningKey(userId: string): Promise<{ deviceId: string; seed: Uint8Array }> {
  await initCrypto();
  const rec = deviceRecordForUser(userId);
  if (!rec?.deviceId) throw new E2eError('no_device');
  const meta = readDevMeta(userId);
  let seed = await loadSecret(devSecretName(userId));

  if (seed && meta?.deviceId === rec.deviceId && meta.registered) return { deviceId: rec.deviceId, seed };

  // New device id (re-joined) or never made: make a fresh key.
  if (!seed || meta?.deviceId !== rec.deviceId) {
    wipe(seed);
    const kp = generateSigningKeyPair();
    seed = kp.seed;
    await storeSecret(devSecretName(userId), seed);
    localStorage.setItem(devMetaKey(userId), JSON.stringify({ deviceId: rec.deviceId, signPub: toBase64Url(kp.publicKey), registered: false }));
  }

  // Register it: the account identity key vouches for it.
  const pub = signingKeyPairFromSeed(seed).publicKey;
  const id = await openMyIdentity(userId);
  let cert: Uint8Array;
  try {
    cert = certifyDevice(id.signSeed, userId, rec.deviceId, pub);
  } finally {
    wipeIdentity(id);
  }
  const { error } = await supabase.from('e2e_device_keys').insert({
    device_id: rec.deviceId,
    user_id: userId,
    sign_pub: toBase64Url(pub),
    cert: toBase64Url(cert),
  });
  if (error) {
    // Already registered: fine if it's this same key (a previous try saved it
    // but the app closed before remembering that).
    const { data } = await supabase.from('e2e_device_keys').select('sign_pub').eq('device_id', rec.deviceId).maybeSingle();
    if (data?.sign_pub !== toBase64Url(pub)) {
      wipe(seed);
      throw new E2eError(data ? 'device_key_lost' : 'server', error.message);
    }
  }
  localStorage.setItem(devMetaKey(userId), JSON.stringify({ deviceId: rec.deviceId, signPub: toBase64Url(pub), registered: true }));
  return { deviceId: rec.deviceId, seed };
}

// ---- key directory (with pinning) ---------------------------------------------------

export interface DeviceKey {
  deviceId: string;
  signPub: Uint8Array;
  createdAt: number;
  revokedAt: number | null;
}

export interface PublicKeys {
  userId: string;
  signPub: Uint8Array;
  hybridPub: HybridPublicKey;
  /** only devices whose certificate checks out */
  devices: DeviceKey[];
  /** their account keys differ from the ones this device pinned earlier */
  keyChanged: boolean;
  /** current identity generation (1 until their first "Reset my keys") */
  generation: number;
}

interface DirRow {
  user_id: string;
  identity_sign_pub: string;
  identity_hybrid_pub: string;
  identity_generation?: number;
  history?: { generation: number; signPub: string; hybridPub: string; vouch: string }[];
  devices: { deviceId: string; signPub: string; cert: string; generation?: number; createdAt: string; revokedAt: string | null }[];
}

/** Public keys of these people (only activated accounts you share a chat with
 * or are friends with come back). Checks device certificates and pins. */
export async function publicKeys(me: string, userIds: string[]): Promise<Map<string, PublicKeys>> {
  await initCrypto();
  const ids = [...new Set(userIds)];
  const { data, error } = await supabase.rpc('e2e_public_keys', { p_user_ids: ids });
  if (error) throw new E2eError('server', error.message);
  const out = new Map<string, PublicKeys>();
  const seen: Record<string, string> = {};
  for (const r of (data ?? []) as DirRow[]) {
    try {
      const signPub = fromBase64Url(r.identity_sign_pub);
      const hybridRaw = fromBase64Url(r.identity_hybrid_pub);
      const generation = r.identity_generation ?? 1;
      // Old generations (3e-e) count only through the chain of vouches that
      // starts at the CURRENT keys (the ones pinned below / Candy-checked).
      const history: HistoryRow[] = [];
      for (const h of r.history ?? []) {
        try {
          history.push({ generation: h.generation, signPub: fromBase64Url(h.signPub), hybridPub: fromBase64Url(h.hybridPub), vouch: fromBase64Url(h.vouch) });
        } catch {
          /* malformed: the chain stops there */
        }
      }
      const gens = trustedGenerations(r.user_id, { generation, signPub, hybridPub: hybridRaw }, history);
      const devices: DeviceKey[] = [];
      for (const d of r.devices ?? []) {
        const dPub = fromBase64Url(d.signPub);
        const certBy = gens.get(d.generation ?? 1);
        if (!certBy || !verifyDeviceCert(certBy.signPub, r.user_id, d.deviceId, dPub, fromBase64Url(d.cert))) continue; // forged or untrusted: ignore
        devices.push({
          deviceId: d.deviceId,
          signPub: dPub,
          createdAt: Date.parse(d.createdAt),
          revokedAt: d.revokedAt ? Date.parse(d.revokedAt) : null,
        });
      }
      seen[r.user_id] = keyFingerprint(signPub, hybridRaw);
      out.set(r.user_id, { userId: r.user_id, signPub, hybridPub: decodeHybridPublicKey(hybridRaw), devices, keyChanged: false, generation });
    } catch {
      /* malformed row: treated as "not ready" */
    }
  }
  const { pins, changed } = checkPins(loadPins(me), seen);
  savePins(me, pins);
  for (const id of changed) {
    const k = out.get(id);
    if (k) k.keyChanged = true;
  }
  return out;
}

// ---- chat keys (epochs) -----------------------------------------------------------------

interface EpochRow {
  chat_id: string;
  epoch: number;
  reason: EpochReason;
  created_by: string;
  device_id: string;
  key_commit: string;
  members: string[];
  sig: string;
  created_at: string;
}

const EPOCH_COLS = 'chat_id, epoch, reason, created_by, device_id, key_commit, members, sig, created_at';

function statementOf(r: EpochRow): EpochStatement {
  return {
    chatId: r.chat_id,
    epoch: r.epoch,
    reason: r.reason,
    createdBy: r.created_by,
    deviceId: r.device_id,
    commit: fromBase64Url(r.key_commit),
    members: r.members,
  };
}

/** The newest chat key's public info (no secret), or null if the chat has none yet. */
export async function latestEpoch(chatId: string): Promise<{ epoch: number; createdAt: number; members: string[]; reason: EpochReason } | null> {
  const { data, error } = await supabase.from('chat_key_epochs').select(EPOCH_COLS).eq('chat_id', chatId).order('epoch', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new E2eError('server', error.message);
  if (!data) return null;
  const r = data as EpochRow;
  return { epoch: r.epoch, createdAt: Date.parse(r.created_at), members: r.members, reason: r.reason };
}

/** Last time anyone pressed "Refresh keys" in this chat (for the button's timer). */
export async function lastRefresh(chatId: string): Promise<number | null> {
  const { data } = await supabase.from('chat_key_epochs').select('created_at').eq('chat_id', chatId).eq('reason', 'refresh')
    .order('epoch', { ascending: false }).limit(1).maybeSingle();
  return data ? Date.parse((data as { created_at: string }).created_at) : null;
}

/** Opens one chat key: checks who made it (device certificate, not revoked
 * at that time), its signature, and that my copy matches the signed commit.
 * The CALLER must wipe the returned key. */
export async function openEpochKey(me: string, chatId: string, epoch: number): Promise<Uint8Array> {
  const [{ data: row, error: e1 }, { data: copy, error: e2 }] = await Promise.all([
    supabase.from('chat_key_epochs').select(EPOCH_COLS).eq('chat_id', chatId).eq('epoch', epoch).maybeSingle(),
    supabase.from('chat_key_copies').select('sealed').eq('chat_id', chatId).eq('epoch', epoch).eq('user_id', me).maybeSingle(),
  ]);
  if (e1 || e2) throw new E2eError('server', (e1 ?? e2)?.message);
  if (!row) throw new E2eError('bad_epoch', 'missing chat key');
  const r = row as EpochRow;

  const creator = (await publicKeys(me, [r.created_by])).get(r.created_by);
  const dev = creator?.devices.find((d) => d.deviceId === r.device_id);
  const madeAt = Date.parse(r.created_at);
  if (!dev || (dev.revokedAt !== null && dev.revokedAt <= madeAt)) throw new E2eError('bad_epoch', 'unknown or removed device');
  const stmt = statementOf(r);
  if (!verifyEpoch(dev.signPub, stmt, fromBase64Url(r.sig))) throw new E2eError('bad_epoch', 'bad signature');

  // My single copy was packed into a bundle (3e-c): take the key from there,
  // checked against the same signed commit.
  if (!copy) return keyFromBundle(me, chatId, epoch, stmt.commit);

  // A copy made before a "Reset my keys" is sealed to an older generation: try each, newest first.
  const id = await openMyIdentity(me);
  try {
    const sealed = fromBase64Url((copy as { sealed: string }).sealed);
    for (const g of id.all) {
      try {
        return openEpochKeyCopy(g.hybrid, chatId, epoch, me, sealed, stmt.commit);
      } catch {
        /* not this generation */
      }
    }
    throw new E2eError('bad_epoch', 'copy does not open');
  } finally {
    wipeIdentity(id);
  }
}

/** Makes the next chat key and seals a copy for every member. Every member must
 * be activated. On 'race' the caller opens the newest key instead. The CALLER
 * must wipe the returned key. */
export async function createEpoch(me: string, chatId: string, members: string[], reason: EpochReason): Promise<{ epoch: number; key: Uint8Array }> {
  await initCrypto();
  const uniq = [...new Set(members)];
  const keys = await publicKeys(me, uniq);
  if (uniq.some((m) => !keys.has(m))) throw new E2eError('member_not_ready');

  const last = await latestEpoch(chatId);
  const epoch = (last?.epoch ?? 0) + 1;
  const dev = await deviceSigningKey(me);
  const key = newEpochKey();
  let ok = false;
  try {
    const stmt: EpochStatement = { chatId, epoch, reason, createdBy: me, deviceId: dev.deviceId, commit: keyCommit(chatId, epoch, key), members: uniq };
    const sig = signEpoch(dev.seed, stmt);
    const { error } = await supabase.from('chat_key_epochs').insert({
      chat_id: chatId,
      epoch,
      reason,
      created_by: me,
      device_id: dev.deviceId,
      key_commit: toBase64Url(stmt.commit),
      members: uniq,
      sig: toBase64Url(sig),
    });
    if (error) {
      const msg = error.message ?? '';
      if (error.code === '23505' || msg.includes('epoch_out_of_order') || msg.includes('chat_already_has_keys')) throw new E2eError('race');
      if (msg.includes('refresh_cooldown') || msg.includes('too_soon')) throw new E2eError('cooldown');
      throw new E2eError('server', msg);
    }
    const copies = uniq.map((m) => ({
      chat_id: chatId,
      epoch,
      user_id: m,
      sealed: toBase64Url(sealEpochKeyFor(keys.get(m)!.hybridPub, chatId, epoch, m, key)),
    }));
    const { error: e2 } = await supabase.from('chat_key_copies').insert(copies);
    if (e2) throw new E2eError('server', e2.message);
    ok = true;
    return { epoch, key };
  } finally {
    wipe(dev.seed);
    if (!ok) wipe(key);
  }
}

// ---- key archive bundles (3e-c) --------------------------------------------------------

// An opened bundle is kept for 60 s (reading old history opens many epochs of
// the same bundle); wiped with every other key on background / log out.
const openedBundles = new Map<string, { entries: BundleEntry[]; at: number }>();
const BUNDLE_TTL = 60_000;

function forgetBundle(k: string) {
  const b = openedBundles.get(k);
  if (b) for (const e of b.entries) wipe(e.key);
  openedBundles.delete(k);
}

async function keyFromBundle(me: string, chatId: string, epoch: number, commit: Uint8Array): Promise<Uint8Array> {
  const { data, error } = await supabase
    .from('chat_key_bundles')
    .select('from_epoch, to_epoch, sealed')
    .eq('chat_id', chatId)
    .eq('user_id', me)
    .lte('from_epoch', epoch)
    .gte('to_epoch', epoch)
    .limit(10);
  if (error) throw new E2eError('server', error.message);
  // A range can have gaps (a key that wasn't packed), so try each one that covers it.
  for (const b of (data ?? []) as { from_epoch: number; to_epoch: number; sealed: string }[]) {
    const cacheKey = `${me}|${chatId}|${b.from_epoch}|${b.to_epoch}`;
    let cached = openedBundles.get(cacheKey);
    if (!cached || Date.now() - cached.at > keyTtl(BUNDLE_TTL)) {
      forgetBundle(cacheKey);
      const id = await openMyIdentity(me);
      let opened: BundleEntry[] | null = null;
      try {
        for (const g of id.all) {
          try {
            opened = openBundle(g.hybrid, chatId, me, b.from_epoch, b.to_epoch, fromBase64Url(b.sealed));
            break;
          } catch {
            /* not this generation */
          }
        }
      } finally {
        wipeIdentity(id);
      }
      if (!opened) continue; // unreadable bundle: try the next
      cached = { entries: opened, at: Date.now() };
      openedBundles.set(cacheKey, cached);
      // Protective mode (rooted phone): a bundle holds many keys, so it's wiped
      // by a timer after 10 s instead of waiting for the next use.
      if (protectiveMode()) {
        const opened = cached;
        setTimeout(() => {
          if (openedBundles.get(cacheKey) === opened) forgetBundle(cacheKey);
        }, keyTtl(BUNDLE_TTL) + 100);
      }
    }
    const hit = cached.entries.find((e) => e.epoch === epoch);
    if (hit && equalBytes(keyCommit(chatId, epoch, hit.key), commit)) return hit.key.slice(); // the caller wipes its own copy
  }
  throw new E2eError('bad_epoch', 'missing chat key');
}

/** Seals a bundle to MY account identity key, taken from my own secret (never
 * from the server's directory, which a hacked server could swap). */
export async function sealMyBundle(me: string, chatId: string, entries: BundleEntry[]): Promise<{ from: number; to: number; sealed: Uint8Array }> {
  const id = await openMyIdentity(me);
  try {
    const sealed = sealBundle(hybridPublicFromSecret(id.hybrid), chatId, me, entries);
    // Prove it opens before anything is deleted.
    const back = openBundle(id.hybrid, chatId, me, sealed.from, sealed.to, sealed.sealed);
    const same = back.length === entries.length && back.every((e, i) => e.epoch === entries[i].epoch && equalBytes(e.key, entries[i].key));
    for (const e of back) wipe(e.key);
    if (!same) throw new E2eError('server', 'bundle check failed');
    return sealed;
  } finally {
    wipeIdentity(id);
  }
}

// ---- memory hygiene -------------------------------------------------------------------

const liveChains = new Set<SendChain>();
const wipers = new Set<() => void>();

/** Other modules holding short-lived keys register a wipe function here. */
export function onWipeKeys(fn: () => void): void {
  wipers.add(fn);
}

/** Send chains register here so they can be wiped together. */
export function trackChain(c: SendChain): SendChain {
  liveChains.add(c);
  return c;
}

/** Wipes every key held in memory (background, App Lock, log out). */
export function wipeAllKeys(): void {
  for (const c of liveChains) c.destroy();
  liveChains.clear();
  for (const k of [...openedBundles.keys()]) forgetBundle(k);
  for (const w of wipers) {
    try {
      w();
    } catch {
      /* keep wiping the rest */
    }
  }
}

/** Removes this account's e2e data from this device (log out / device removed). */
export function forgetE2eOnDevice(userId: string): void {
  wipeAllKeys();
  for (const k of [
    idSecretsKey(userId), devMetaKey(userId), `sweet.e2e.pins.${userId}`,
    // reactions (3c-a) and read markers / ticks (3d) kept on this device
    `sweet.e2e.rv.${userId}`, `sweet.e2e.rq.${userId}`,
    `sweet.e2e.cv.${userId}`, `sweet.e2e.rcq.${userId}`, `sweet.e2e.or.${userId}`, `sweet.e2e.rcptSeeded.${userId}`,
    `sweet.e2e.checked.${userId}`, `sweet.e2e.sec.${userId}`, // Candy Check (3e-b)
    `sweet.e2e.state.${userId}`, `sweet.e2e.lr.${userId}`, // saved chat states + last refresh (offline-first)
    `sweet.e2e.packAt.${userId}`, // last key archive packing (3e-c)
  ]) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  }
}
