import { describe, it, expect } from 'vitest';
import { parseLatest, formatSize } from './appRelease';

const BASE = 'https://abcdefghijklmnop.supabase.co';
const good = () => ({
  schema: 1,
  android: {
    version: '1.0',
    versionCode: 1,
    file: 'sweet-1.0.apk',
    sizeBytes: 14221372,
    sha256: 'a'.repeat(64),
    releasedAt: '2026-12-12T10:00:00.000Z',
  },
});

describe('parseLatest', () => {
  it('builds the download address itself from the app\'s own Supabase address', () => {
    const r = parseLatest(good(), BASE)!;
    expect(r.url).toBe(`${BASE}/storage/v1/object/public/app-downloads/sweet-1.0.apk?download=sweet-1.0.apk`);
    expect(r.version).toBe('1.0');
    expect(r.sizeBytes).toBe(14221372);
  });
  it('ignores a trailing slash on the base', () => {
    expect(parseLatest(good(), BASE + '/')!.url.startsWith(`${BASE}/storage/`)).toBe(true);
  });
  it('never uses an address written inside the json', () => {
    const j: any = good();
    j.android.url = 'https://evil.example/app.apk';
    expect(parseLatest(j, BASE)!.url).not.toContain('evil');
  });
  it.each([
    ['path tricks', 'file', '../../evil.apk'],
    ['other host in file', 'file', 'https://evil.example/sweet-1.0.apk'],
    ['wrong name', 'file', 'virus.apk'],
    ['wrong extension', 'file', 'sweet-1.0.exe'],
    ['slash in name', 'file', 'sweet-1/0.apk'],
    ['query in name', 'file', 'sweet-1.0.apk?x=1'],
    ['odd version', 'version', '1.0 <script>'],
    ['version code 0', 'versionCode', 0],
    ['version code text', 'versionCode', '1'],
    ['fraction code', 'versionCode', 1.5],
    ['size 0', 'sizeBytes', 0],
    ['size too big', 'sizeBytes', 101 * 1024 * 1024],
    ['size text', 'sizeBytes', '14'],
    ['bad date', 'releasedAt', 'yesterday'],
    ['short checksum', 'sha256', 'abc'],
  ])('rejects %s', (_l, field, value) => {
    const j: any = good();
    j.android[field] = value;
    expect(parseLatest(j, BASE)).toBeNull();
  });
  it('rejects wrong shapes', () => {
    expect(parseLatest(null, BASE)).toBeNull();
    expect(parseLatest('x', BASE)).toBeNull();
    expect(parseLatest({ schema: 2, android: good().android }, BASE)).toBeNull();
    expect(parseLatest({ schema: 1 }, BASE)).toBeNull();
    expect(parseLatest(good(), '')).toBeNull();
  });
});

describe('formatSize', () => {
  it('is readable', () => {
    expect(formatSize(14221372)).toBe('13.6 MB');
    expect(formatSize(500)).toBe('1 KB');
    expect(formatSize(300 * 1024)).toBe('300 KB');
  });
});
