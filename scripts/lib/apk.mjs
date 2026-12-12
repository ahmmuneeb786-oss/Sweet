// Reads an APK (a zip file) WITHOUT extracting it to disk and decides whether
// it is safe to hand to users. Used by scripts/publish-apk.mjs.
// No dependencies: a tiny zip reader on node:zlib.
import { inflateRawSync } from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** List the entries of a zip held in memory. */
export function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip/APK file (no end-of-archive record).');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('Zip64 archives are not supported.');
  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) throw new Error('Broken zip directory.');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({ name, method, csize, usize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Bytes of one entry. */
export function readEntry(buf, e) {
  if (buf.readUInt32LE(e.offset) !== LOC_SIG) throw new Error(`Broken entry: ${e.name}`);
  const nameLen = buf.readUInt16LE(e.offset + 26);
  const extraLen = buf.readUInt16LE(e.offset + 28);
  const start = e.offset + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + e.csize);
  if (e.method === 0) return raw;
  if (e.method === 8) return inflateRawSync(raw);
  throw new Error(`Unknown compression (${e.method}) in ${e.name}`);
}

// Files that must never be inside an app people download.
// reason = why, shown to the owner.
const FORBIDDEN_NAMES = [
  [/(^|\/)\.env([./]|$)/i, 'environment file (secrets)'],
  [/\.(jks|keystore|p12|pfx|pem|key|p8)$/i, 'signing/private key file'],
  [/keystore\.properties$/i, 'signing passwords'],
  [/local\.properties$/i, 'local PC paths'],
  [/(^|\/)(id_rsa|id_ed25519)/i, 'ssh key'],
  [/\.(map)$/i, 'source map (not needed to run the app)'],
  [/\.(ts|tsx)$/i, 'TypeScript source (not needed to run the app)'],
  [/\.(sql)$/i, 'database script'],
  [/(^|\/)node_modules\//i, 'node_modules folder'],
  [/(^|\/)\.git(\/|$)/i, 'git data'],
  [/(^|\/)(supabase|docs|scripts|src-tauri)\//i, 'project folder that is not part of the app'],
];

const TEXT_EXT = /\.(js|mjs|cjs|html|htm|json|xml|txt|properties|css|webmanifest|svg|yml|yaml|toml|md)$/i;

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/sb_secret_[A-Za-z0-9_-]{10,}/, 'a Supabase secret key (sb_secret_...)'],
  [/\b(storePassword|keyPassword)\s*=/, 'signing passwords'],
  [/\bSUPABASE_SERVICE_ROLE_KEY\s*[=:]\s*["']?eyJ/, 'the service role key'],
];

const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

function jwtRole(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.role === 'string' ? payload.role : null;
  } catch { return null; }
}

/**
 * Look at a whole APK. Returns { problems, warnings, info }.
 * problems.length > 0  => do NOT publish.
 */
export function inspectApk(buf) {
  const problems = [];
  const warnings = [];
  let entries;
  try { entries = readZipEntries(buf); }
  catch (e) { return { problems: [e.message], warnings, info: {} }; }

  const names = entries.map((e) => e.name);
  if (!names.includes('AndroidManifest.xml')) problems.push('No AndroidManifest.xml: this is not an Android app.');
  if (!names.some((n) => /^classes\d*\.dex$/.test(n))) problems.push('No app code (classes.dex) found.');

  // Signature: v2/v3 block (checked by bytes) or old-style v1 files.
  const signedV2 = buf.includes(Buffer.from('APK Sig Block 42'));
  const signedV1 = names.some((n) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(n));
  if (!signedV2 && !signedV1) problems.push('The APK is not signed. Phones refuse to install unsigned apps.');

  const anonKeys = new Set();
  let serviceRoleMentions = 0;

  for (const e of entries) {
    if (e.name.endsWith('/')) continue;
    for (const [re, why] of FORBIDDEN_NAMES) {
      if (re.test(e.name)) { problems.push(`Forbidden file inside the APK: ${e.name} (${why}).`); break; }
    }
    if (!TEXT_EXT.test(e.name) || e.usize > 30 * 1024 * 1024) continue;
    let text;
    try { text = readEntry(buf, e).toString('utf8'); } catch { continue; }
    for (const [re, what] of SECRET_PATTERNS) {
      if (re.test(text)) problems.push(`${e.name} contains ${what}.`);
    }
    for (const m of text.matchAll(JWT_RE)) {
      const role = jwtRole(m[0]);
      if (role === 'service_role') problems.push(`${e.name} contains a service_role key.`);
      else if (role === 'anon') anonKeys.add(m[0].slice(0, 12) + '…');
    }
    for (const m of text.matchAll(/sb_publishable_[A-Za-z0-9_-]{10,}/g)) anonKeys.add(m[0].slice(0, 18) + '…');
    if (/service_role/.test(text)) serviceRoleMentions++;
  }
  if (serviceRoleMentions > 0) {
    warnings.push(`The words "service_role" appear in ${serviceRoleMentions} file(s). No real key was found (checked every key-shaped string); this is usually library text.`);
  }

  return {
    problems,
    warnings,
    info: { fileCount: entries.length, signedV2, signedV1, anonKeysFound: anonKeys.size },
  };
}
