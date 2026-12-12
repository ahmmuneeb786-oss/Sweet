import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { inspectApk, readZipEntries } from './apk.mjs';

// Builds a tiny zip (stored, no compression) so the checker can be tried on
// APKs that are deliberately bad.
function zip(files) {
  const locals = [];
  const cens = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameB = Buffer.from(name);
    const data = Buffer.from(content);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(20, 4);
    loc.writeUInt32LE(data.length, 18);
    loc.writeUInt32LE(data.length, 22);
    loc.writeUInt16LE(nameB.length, 26);
    locals.push(loc, nameB, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameB.length, 28);
    cen.writeUInt32LE(offset, 42);
    cens.push(cen, nameB);
    offset += 30 + nameB.length + data.length;
  }
  const cd = Buffer.concat(cens);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const GOOD = {
  'AndroidManifest.xml': 'x',
  'classes.dex': 'x',
  'META-INF/CERT.RSA': 'sig',
  'assets/public/index.html': '<html></html>',
  'assets/public/assets/index-abc.js': 'console.log(1)',
};
const jwt = (role) =>
  'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.abcdefghijklmnop';

describe('inspectApk', () => {
  it('passes a clean, signed app', () => {
    const r = inspectApk(zip(GOOD));
    expect(r.problems).toEqual([]);
  });
  it('refuses an unsigned app', () => {
    const { 'META-INF/CERT.RSA': _x, ...rest } = GOOD;
    expect(inspectApk(zip(rest)).problems.join()).toMatch(/not signed/);
  });
  it('refuses something that is not an app', () => {
    expect(inspectApk(zip({ 'a.txt': 'hi' })).problems.length).toBeGreaterThan(0);
    expect(inspectApk(Buffer.from('not a zip at all')).problems.length).toBeGreaterThan(0);
  });
  it.each([
    ['.env', 'assets/public/.env'],
    ['.env.local', '.env.local'],
    ['keystore file', 'assets/sweet-release.jks'],
    ['keystore.properties', 'keystore.properties'],
    ['local.properties', 'android/local.properties'],
    ['source map', 'assets/public/assets/index-abc.js.map'],
    ['TypeScript source', 'src/App.tsx'],
    ['sql', 'supabase/migrations/1.sql'],
    ['docs folder', 'docs/PROGRESS.md'],
  ])('refuses %s', (_label, name) => {
    const r = inspectApk(zip({ ...GOOD, [name]: 'x' }));
    expect(r.problems.join()).toMatch(/Forbidden file/);
  });
  it('refuses a service_role key hidden in the web bundle', () => {
    const r = inspectApk(zip({ ...GOOD, 'assets/public/assets/index-abc.js': `const k="${jwt('service_role')}"` }));
    expect(r.problems.join()).toMatch(/service_role key/);
  });
  it('allows the public anon key', () => {
    const r = inspectApk(zip({ ...GOOD, 'assets/public/assets/index-abc.js': `const k="${jwt('anon')}"` }));
    expect(r.problems).toEqual([]);
    expect(r.info.anonKeysFound).toBe(1);
  });
  it('counts the new-style public key (sb_publishable_) as public, not secret', () => {
    const r = inspectApk(zip({ ...GOOD, 'assets/a.js': 'k="sb_publishable_abcdefghij1234"' }));
    expect(r.problems).toEqual([]);
    expect(r.info.anonKeysFound).toBe(1);
  });
  it('refuses a private key and signing passwords', () => {
    expect(inspectApk(zip({ ...GOOD, 'assets/a.txt': '-----BEGIN PRIVATE KEY-----' })).problems.length).toBe(1);
    expect(inspectApk(zip({ ...GOOD, 'assets/a.properties': 'storePassword=abc' })).problems.length).toBe(1);
    expect(inspectApk(zip({ ...GOOD, 'assets/a.js': 'x="sb_secret_abcdefghij1234"' })).problems.length).toBe(1);
  });
  it('reads the entries it wrote', () => {
    expect(readZipEntries(zip(GOOD)).map((e) => e.name)).toEqual(Object.keys(GOOD));
  });
});

describe('the real debug APK on this PC (skipped if absent)', () => {
  const p = 'android/app/build/outputs/apk/debug/app-debug.apk';
  it.skipIf(!existsSync(p))('has nothing forbidden inside', () => {
    expect(inspectApk(readFileSync(p)).problems).toEqual([]);
  });
});
