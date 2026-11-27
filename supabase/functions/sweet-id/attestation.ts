// Hardware key attestation (encryption Phase 3, step 3e-d-2). Own DER/X.509
// reader, no database; one library: @noble/curves for EC signatures. Runs in
// the sweet-id edge function AND in the app's unit tests (attestation.test.ts).
// Plan: docs/encryption/PHASE3_PLAN.md §15.5.
//
// The phone's secure chip makes a fresh key and signs a certificate chain
// about it. The chain ends at one of Google's PUBLIC root keys (pinned below,
// checked offline: the phone never contacts Google for this). The first
// certificate carries the chip's own statement ("key description"):
//   - the server's one-time challenge (so an old chain can't be replayed)
//   - whether the bootloader is locked and the system booted untouched
//   - which app asked + the fingerprint of its signing key (real Sweet?)
//   - whether the chip (TEE / StrongBox) or only software made the statement
//
// Verdict:
//   red    = PROVEN by the chip: unlocked bootloader, modified system, not the
//            real Sweet app, or a chip key Google has revoked (leaked).
//   yellow = can't prove anything (no chain, broken chain, unknown root,
//            software-only, stale challenge). Never blocks: red needs proof.
//   green  = the chip vouches for a locked, untouched phone and the real app.
// Honest limit: a professional attacker with a leaked, NOT-yet-revoked chip key
// or a system exploit can still pass as green.

// The server maps this import to npm:@noble/curves@2.4.0 (deno.json next to
// this file); the app's tests use the same version from node_modules.
import { p256, p384, p521 } from '@noble/curves/nist.js';

// ---- pinned Google roots ------------------------------------------------------
// SHA-256 of each root's SubjectPublicKeyInfo, from
// https://developer.android.com/privacy-and-security/security-key-attestation
// (fetched 2026-11-26): the RSA-4096 root (all of Google's RSA root
// certificates share this key) and the ECDSA P-384 "Key Attestation CA1" root
// that signs chains from 2026-02-01.
export const GOOGLE_ROOT_KEY_SHA256 = [
  'feb2ea7551ee316ed4bb443c8293b884dbfdea40b603ee3e4f4a897e4580fbae',
  '3ee44512a1af2beb39c889490c60ea3f82e43f5d5a5532f5ab9419f676cd07ec',
];

export const KEY_DESCRIPTION_OID = '1.3.6.1.4.1.11129.2.1.17';
export const MAX_CHAIN = 10;
export const MAX_CERT_BYTES = 8192;

// ---- tiny DER reader ------------------------------------------------------------

export interface Der {
  cls: number; // 0 universal, 1 application, 2 context, 3 private
  constructed: boolean;
  tag: number;
  /** whole element (header + value) */
  raw: Uint8Array;
  value: Uint8Array;
}

class DerError extends Error {}

export function readDer(buf: Uint8Array, pos = 0): { node: Der; next: number } {
  const start = pos;
  if (pos >= buf.length) throw new DerError('eof');
  const b0 = buf[pos++];
  const cls = b0 >> 6;
  const constructed = (b0 & 0x20) !== 0;
  let tag = b0 & 0x1f;
  if (tag === 0x1f) {
    tag = 0;
    for (let i = 0; ; i++) {
      if (pos >= buf.length || i > 4) throw new DerError('tag');
      const b = buf[pos++];
      tag = tag * 128 + (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
  }
  if (pos >= buf.length) throw new DerError('len');
  let len = buf[pos++];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new DerError('len'); // no indefinite length in DER
    len = 0;
    for (let i = 0; i < n; i++) {
      if (pos >= buf.length) throw new DerError('len');
      len = len * 256 + buf[pos++];
    }
  }
  const end = pos + len;
  if (end > buf.length) throw new DerError('overflow');
  return { node: { cls, constructed, tag, raw: buf.subarray(start, end), value: buf.subarray(pos, end) }, next: end };
}

export function derChildren(node: Der): Der[] {
  const out: Der[] = [];
  let pos = 0;
  while (pos < node.value.length) {
    const r = readDer(node.value, pos);
    out.push(r.node);
    pos = r.next;
    if (out.length > 1000) throw new DerError('too many');
  }
  return out;
}

function parseOne(buf: Uint8Array): Der {
  const r = readDer(buf, 0);
  if (r.next !== buf.length) throw new DerError('trailing bytes');
  return r.node;
}

const isUniv = (n: Der | undefined, tag: number): n is Der => !!n && n.cls === 0 && n.tag === tag;

export function derOid(n: Der): string {
  if (!isUniv(n, 6) || n.value.length === 0) throw new DerError('oid');
  const v = n.value;
  const parts: number[] = [];
  let acc = 0;
  for (let i = 0; i < v.length; i++) {
    acc = acc * 128 + (v[i] & 0x7f);
    if ((v[i] & 0x80) === 0) {
      if (parts.length === 0) {
        const first = acc < 80 ? Math.floor(acc / 40) : 2;
        parts.push(first, acc - first * 40);
      } else parts.push(acc);
      acc = 0;
    }
  }
  return parts.join('.');
}

function derInt(n: Der | undefined): number {
  if (!n || n.cls !== 0 || (n.tag !== 2 && n.tag !== 10) || n.value.length === 0 || n.value.length > 6) throw new DerError('int');
  let x = 0;
  for (const b of n.value) x = x * 256 + b;
  if (n.value[0] & 0x80) x -= 2 ** (8 * n.value.length);
  return x;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** Serial number as lowercase hex without leading zeros (Google's status list format). */
function serialHex(n: Der): string {
  if (!isUniv(n, 2)) throw new DerError('serial');
  const h = hex(n.value).replace(/^0+/, '');
  return h || '0';
}

// ---- certificates ---------------------------------------------------------------

export interface Cert {
  tbs: Uint8Array;
  sigAlg: string;
  signature: Uint8Array;
  serial: string;
  spki: Uint8Array;
  keyAlg: string; // 1.2.840.113549.1.1.1 (RSA) or 1.2.840.10045.2.1 (EC)
  curve: string | null;
  extensions: Map<string, Uint8Array>;
  duplicateExtension: boolean;
}

export function parseCert(der: Uint8Array): Cert {
  const top = parseOne(der);
  const [tbsN, algN, sigN] = derChildren(top);
  if (!isUniv(tbsN, 16) || !isUniv(algN, 16) || !isUniv(sigN, 3) || sigN.value[0] !== 0) throw new DerError('cert');
  const t = derChildren(tbsN);
  let i = 0;
  if (t[i]?.cls === 2 && t[i].tag === 0) i++; // [0] version
  const serial = serialHex(t[i++]);
  i++; // signature algorithm (inside TBS)
  i++; // issuer
  i++; // validity (not enforced: attestation certificates are known to carry odd dates)
  i++; // subject
  const spkiN = t[i++];
  if (!isUniv(spkiN, 16)) throw new DerError('spki');
  const [keyAlgN] = derChildren(spkiN);
  const keyAlgParts = derChildren(keyAlgN);
  const keyAlg = derOid(keyAlgParts[0]);
  const curve = keyAlgParts[1] && isUniv(keyAlgParts[1], 6) ? derOid(keyAlgParts[1]) : null;
  const extensions = new Map<string, Uint8Array>();
  let duplicateExtension = false;
  for (; i < t.length; i++) {
    if (t[i].cls === 2 && t[i].tag === 3) {
      const [seq] = derChildren(t[i]);
      for (const ext of derChildren(seq)) {
        const parts = derChildren(ext);
        const oid = derOid(parts[0]);
        const val = parts[parts.length - 1];
        if (!isUniv(val, 4)) throw new DerError('ext');
        if (extensions.has(oid)) duplicateExtension = true;
        extensions.set(oid, val.value);
      }
    }
  }
  return {
    tbs: tbsN.raw,
    sigAlg: derOid(derChildren(algN)[0]),
    signature: sigN.value.subarray(1),
    serial,
    spki: spkiN.raw,
    keyAlg,
    curve,
    extensions,
    duplicateExtension,
  };
}

const HASH_OF: Record<string, { kind: 'ec' | 'rsa'; hash: string }> = {
  '1.2.840.10045.4.3.2': { kind: 'ec', hash: 'SHA-256' },
  '1.2.840.10045.4.3.3': { kind: 'ec', hash: 'SHA-384' },
  '1.2.840.10045.4.3.4': { kind: 'ec', hash: 'SHA-512' },
  '1.2.840.113549.1.1.11': { kind: 'rsa', hash: 'SHA-256' },
  '1.2.840.113549.1.1.12': { kind: 'rsa', hash: 'SHA-384' },
  '1.2.840.113549.1.1.13': { kind: 'rsa', hash: 'SHA-512' },
};
const CURVES: Record<string, { name: 'P-256' | 'P-384' | 'P-521'; size: number }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32 },
  '1.3.132.0.34': { name: 'P-384', size: 48 },
  '1.3.132.0.35': { name: 'P-521', size: 66 },
};
const NOBLE = { 'P-256': p256, 'P-384': p384, 'P-521': p521 };

/** DER ECDSA signature → raw r||s of the curve's size. */
function ecdsaRaw(der: Uint8Array, size: number): Uint8Array | null {
  try {
    const seq = parseOne(der);
    const [r, s] = derChildren(seq);
    if (!isUniv(r, 2) || !isUniv(s, 2)) return null;
    const out = new Uint8Array(size * 2);
    for (const [k, n] of [[0, r], [1, s]] as const) {
      let v = n.value;
      while (v.length > size && v[0] === 0) v = v.subarray(1);
      if (v.length > size) return null;
      out.set(v, k * size + (size - v.length));
    }
    return out;
  } catch {
    return null;
  }
}

/** The raw EC point inside an EC SubjectPublicKeyInfo. */
function ecPoint(spki: Uint8Array): Uint8Array {
  const bits = derChildren(parseOne(spki))[1];
  if (!isUniv(bits, 3) || bits.value[0] !== 0) throw new DerError('ec key');
  return bits.value.subarray(1);
}

/** Is `child` signed by `issuer`'s key?
 * EC signatures use @noble/curves (audited, same family as @noble/post-quantum),
 * because real chains mix key and hash sizes (the owner's Redmi: a P-384 key
 * signing with SHA-256) and the server's WebCrypto (Deno) refuses such pairs.
 * RSA uses WebCrypto. Never throws: any problem = "not signed" (2026-11-27 fix:
 * a rejected verify used to escape as a server crash). */
export async function signedBy(child: Cert, issuer: Cert): Promise<boolean> {
  const alg = HASH_OF[child.sigAlg];
  if (!alg) return false;
  try {
    if (alg.kind === 'ec') {
      if (issuer.keyAlg !== '1.2.840.10045.2.1' || !issuer.curve || !CURVES[issuer.curve]) return false;
      const c = CURVES[issuer.curve];
      const raw = ecdsaRaw(child.signature, c.size);
      if (!raw) return false;
      const digest = new Uint8Array(await crypto.subtle.digest(alg.hash, child.tbs as BufferSource));
      return NOBLE[c.name].verify(raw, digest, ecPoint(issuer.spki), { prehash: false, lowS: false, format: 'compact' });
    }
    if (issuer.keyAlg !== '1.2.840.113549.1.1.1') return false;
    const key = await crypto.subtle.importKey('spki', issuer.spki as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash: alg.hash }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, child.signature as BufferSource, child.tbs as BufferSource);
  } catch {
    return false;
  }
}

async function sha256Hex(b: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource)));
}

// ---- the chip's statement (KeyDescription) ------------------------------------------

export interface KeyFacts {
  securityLevel: number; // 0 software, 1 TEE, 2 StrongBox
  challenge: Uint8Array;
  deviceLocked: boolean | null;
  bootState: number | null; // 0 verified, 1 self-signed, 2 unverified, 3 failed
  packageNames: string[];
  signerDigests: string[]; // hex SHA-256 of the app's signing certificates
}

/** AuthorizationList → map of [tag] → inner element. */
function authList(n: Der): Map<number, Der> {
  const m = new Map<number, Der>();
  if (!isUniv(n, 16)) return m;
  for (const e of derChildren(n)) {
    if (e.cls !== 2) continue;
    const inner = derChildren(e)[0];
    if (inner) m.set(e.tag, inner);
  }
  return m;
}

export function parseKeyDescription(ext: Uint8Array): KeyFacts {
  const kd = derChildren(parseOne(ext));
  if (kd.length < 8) throw new DerError('key description');
  const securityLevel = derInt(kd[1]);
  const challenge = isUniv(kd[4], 4) ? kd[4].value : new Uint8Array();
  const sw = authList(kd[6]);
  const hw = authList(kd[7]);

  let deviceLocked: boolean | null = null;
  let bootState: number | null = null;
  const rot = hw.get(704); // rootOfTrust: only trusted when the CHIP enforces it
  if (rot && isUniv(rot, 16)) {
    const r = derChildren(rot);
    if (isUniv(r[1], 1)) deviceLocked = r[1].value[0] !== 0;
    if (r[2]) bootState = derInt(r[2]);
  }

  const packageNames: string[] = [];
  const signerDigests: string[] = [];
  const appId = sw.get(709) ?? hw.get(709); // attestationApplicationId (an OCTET STRING holding DER)
  if (appId && isUniv(appId, 4)) {
    const [infos, digests] = derChildren(parseOne(appId.value));
    for (const info of infos ? derChildren(infos) : []) {
      const name = derChildren(info)[0];
      if (isUniv(name, 4)) packageNames.push(new TextDecoder().decode(name.value));
    }
    for (const d of digests ? derChildren(digests) : []) if (isUniv(d, 4)) signerDigests.push(hex(d.value));
  }
  return { securityLevel, challenge, deviceLocked, bootState, packageNames, signerDigests };
}

// ---- verdict ------------------------------------------------------------------

export type AttestLevel = 'green' | 'yellow' | 'red';
export type AttestReason =
  // red: proven by the chip
  | 'bootloader_unlocked'
  | 'system_modified'
  | 'not_genuine_app'
  | 'revoked_key'
  // yellow: can't prove
  | 'no_chain'
  | 'bad_chain'
  | 'unknown_root'
  | 'software_only'
  | 'stale_challenge';

const RED = new Set<AttestReason>(['bootloader_unlocked', 'system_modified', 'not_genuine_app', 'revoked_key']);

export interface AttestOptions {
  challenge: Uint8Array;
  packageName: string;
  /** hex SHA-256 of Sweet's signing certificate(s); empty = don't check the app (not configured yet) */
  appDigests: string[];
  /** Google's revoked serials (lowercase hex); null = list unavailable (skip that part) */
  revoked: Set<string> | null;
}

export interface AttestResult {
  level: AttestLevel;
  reasons: AttestReason[];
}

function result(reasons: AttestReason[]): AttestResult {
  const uniq = [...new Set(reasons)];
  const level: AttestLevel = uniq.some((r) => RED.has(r)) ? 'red' : uniq.length ? 'yellow' : 'green';
  return { level, reasons: uniq };
}

/** The whole check: chain (leaf first) → verdict. Never throws. */
export async function verifyAttestation(chainDer: Uint8Array[], o: AttestOptions): Promise<AttestResult> {
  if (!chainDer.length) return result(['no_chain']);
  if (chainDer.length > MAX_CHAIN || chainDer.some((c) => c.length === 0 || c.length > MAX_CERT_BYTES)) return result(['bad_chain']);
  let certs: Cert[];
  try {
    certs = chainDer.map(parseCert);
  } catch {
    return result(['bad_chain']);
  }
  for (let i = 0; i + 1 < certs.length; i++) {
    if (!await signedBy(certs[i], certs[i + 1])) return result(['bad_chain']);
  }
  const root = certs[certs.length - 1];
  if (!GOOGLE_ROOT_KEY_SHA256.includes(await sha256Hex(root.spki))) return result(['unknown_root']);

  // A chip key Google revoked (leaked): someone may be faking a clean phone with it.
  if (o.revoked && certs.some((c) => o.revoked!.has(c.serial))) return result(['revoked_key']);

  // The statement must be on the first certificate only (Google's guidance).
  const leaf = certs[0];
  const ext = leaf.extensions.get(KEY_DESCRIPTION_OID);
  if (!ext || leaf.duplicateExtension || certs.slice(1).some((c) => c.extensions.has(KEY_DESCRIPTION_OID))) return result(['bad_chain']);
  let f: KeyFacts;
  try {
    f = parseKeyDescription(ext);
  } catch {
    return result(['bad_chain']);
  }

  const reasons: AttestReason[] = [];
  if (f.challenge.length !== o.challenge.length || f.challenge.some((b, i) => b !== o.challenge[i])) reasons.push('stale_challenge');
  if (f.securityLevel < 1) {
    // Software-only statements can be forged by root: they prove nothing either way.
    reasons.push('software_only');
    return result(reasons);
  }
  if (f.deviceLocked === false) reasons.push('bootloader_unlocked');
  if (f.bootState !== null && f.bootState !== 0) reasons.push(f.deviceLocked === false ? 'bootloader_unlocked' : 'system_modified');
  if (o.appDigests.length) {
    const genuine =
      f.packageNames.includes(o.packageName) &&
      f.signerDigests.length > 0 &&
      f.signerDigests.every((d) => o.appDigests.includes(d.toLowerCase()));
    if (!genuine) reasons.push('not_genuine_app');
  }
  // A stale challenge never turns red into green, and alone it's only "can't prove".
  return result(reasons);
}
