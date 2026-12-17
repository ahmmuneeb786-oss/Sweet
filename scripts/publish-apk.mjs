#!/usr/bin/env node
// Publishes the Android app to the website's download button.
//   node scripts/publish-apk.mjs --dry-run     (checks only, uploads nothing)
//   node scripts/publish-apk.mjs               (checks, then uploads)
//
// Needs (set in YOUR shell; never saved in a file, never shown by this script):
//   SUPABASE_URL                e.g. https://abcd.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY   Dashboard > Project Settings > API Keys > the SECRET key (sb_secret_...).
//                               This project's legacy keys (anon, service_role) are disabled.
// Full guide: docs/app-download/LATER_UPDATES.md
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectApk } from './lib/apk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUCKET = 'app-downloads';
const RELEASE_APK = path.join(ROOT, 'android/app/build/outputs/apk/release/app-release.apk');
const GRADLE = path.join(ROOT, 'android/app/build.gradle');
const MAX_BYTES = 50 * 1024 * 1024; // Supabase free plan cap per upload
const VERSION_RE = /^[0-9A-Za-z._-]{1,32}$/;

const dryRun = process.argv.includes('--dry-run');
const fail = (msg) => { console.error(`\nSTOPPED: ${msg}\n`); process.exit(1); };
const step = (msg) => console.log(`\n• ${msg}`);

// 1. Which file? Only the signed RELEASE build, from its fixed place.
step('Looking for the release APK');
if (!existsSync(RELEASE_APK)) {
  fail(`No release APK at ${path.relative(ROOT, RELEASE_APK)}.\n  Build it first (docs/app-download/LATER_UPDATES.md, step 2). A debug APK is never published.`);
}
const apk = readFileSync(RELEASE_APK);
console.log(`  ${path.relative(ROOT, RELEASE_APK)}  ${(apk.length / 1048576).toFixed(1)} MB`);
if (apk.length > MAX_BYTES) fail('The APK is bigger than 50 MB (Supabase free plan limit).');

// 2. Version from build.gradle (plain text; not secret).
step('Reading the version');
const gradle = readFileSync(GRADLE, 'utf8');
const versionName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1];
const versionCode = Number(/versionCode\s+(\d+)/.exec(gradle)?.[1]);
if (!versionName || !VERSION_RE.test(versionName)) fail('versionName in android/app/build.gradle is missing or has odd characters.');
if (!Number.isInteger(versionCode) || versionCode < 1) fail('versionCode in android/app/build.gradle is missing.');
console.log(`  versionName ${versionName}, versionCode ${versionCode}`);
const file = `sweet-${versionName}.apk`;

// 3. Look inside the APK. Anything that should not be there stops everything.
step('Checking what is inside the APK');
const report = inspectApk(apk);
console.log(`  ${report.info.fileCount ?? '?'} files; signed: ${report.info.signedV2 || report.info.signedV1 ? 'yes' : 'NO'}; public (anon) keys found: ${report.info.anonKeysFound ?? 0} (these are meant to be public)`);
for (const w of report.warnings) console.log(`  note: ${w}`);
if (report.problems.length) {
  for (const p of report.problems) console.error(`  PROBLEM: ${p}`);
  fail('The APK contains something users must not get. Nothing was uploaded.');
}
console.log('  clean');

const sha256 = createHash('sha256').update(apk).digest('hex');
const latest = {
  schema: 1,
  android: {
    version: versionName,
    versionCode,
    file,
    sizeBytes: apk.length,
    sha256,
    releasedAt: new Date().toISOString(),
  },
};

if (dryRun) {
  console.log('\nDRY RUN: nothing uploaded. This is what would be published:');
  console.log(`  ${BUCKET}/${file}  (${apk.length} bytes, sha256 ${sha256})`);
  console.log(`  ${BUCKET}/latest.json\n${JSON.stringify(latest, null, 2)}\n`);
  process.exit(0);
}

// 4. Upload. Needs the owner's service key from the environment.
const base = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)) fail('SUPABASE_URL is not set (or is not https://<project>.supabase.co).');
if (!key) fail('SUPABASE_SERVICE_ROLE_KEY is not set in this shell.');
// New-style secret keys (sb_secret_...) are NOT JWTs: they go in the apikey header only.
// The old service_role key (a JWT, eyJ...) is disabled on this project but still works elsewhere.
const auth = key.startsWith('sb_secret_') ? { apikey: key } : { Authorization: `Bearer ${key}`, apikey: key };
const publicUrl = (name) => `${base}/storage/v1/object/public/${BUCKET}/${name}`;

step('Comparing with the version already published');
const cur = await fetch(publicUrl('latest.json'), { cache: 'no-store' }).catch(() => null);
if (cur && cur.ok) {
  const prev = (await cur.json().catch(() => null))?.android;
  if (prev && Number.isInteger(prev.versionCode)) {
    console.log(`  published now: ${prev.version} (versionCode ${prev.versionCode})`);
    if (versionCode <= prev.versionCode) {
      fail(`versionCode ${versionCode} is not higher than the published ${prev.versionCode}. Phones would refuse the update. Raise versionCode in android/app/build.gradle and rebuild.`);
    }
  }
} else {
  console.log('  nothing published yet (first release)');
}

async function upload(name, body, contentType, upsert, cacheControl) {
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/${name}`, {
    method: 'POST',
    headers: { ...auth, 'content-type': contentType, 'x-upsert': upsert ? 'true' : 'false', 'cache-control': cacheControl },
    body,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    // Never print the key; the response body does not contain it.
    fail(`Upload of ${name} failed (${res.status}): ${text.slice(0, 300)}${res.status === 400 || res.status === 409 ? '\n  If it says "already exists": this version was published before. Raise versionName/versionCode and rebuild.' : ''}`);
  }
}

// APK first, latest.json second: users never see a pointer to a missing file.
step(`Uploading ${file}`);
await upload(file, apk, 'application/vnd.android.package-archive', false, 'max-age=31536000');
step('Uploading latest.json');
await upload('latest.json', JSON.stringify(latest, null, 2), 'application/json', true, 'max-age=60');

// 5. Check what the PUBLIC sees, byte for byte.
step('Checking the public copy');
const got = await fetch(publicUrl(file), { cache: 'no-store' });
if (!got.ok) fail(`The public link for ${file} answers ${got.status}.`);
const gotBytes = Buffer.from(await got.arrayBuffer());
const gotSha = createHash('sha256').update(gotBytes).digest('hex');
if (gotBytes.length !== apk.length || gotSha !== sha256) fail('The downloaded file differs from the one uploaded!');
const gotJson = await (await fetch(publicUrl('latest.json'), { cache: 'no-store' })).json().catch(() => null);
if (gotJson?.android?.sha256 !== sha256) fail('latest.json does not match the upload.');
console.log(`  public file matches (sha256 ${sha256.slice(0, 16)}…)`);
console.log(`\nPUBLISHED Sweet ${versionName} (versionCode ${versionCode}). The website button now offers it.\n`);
