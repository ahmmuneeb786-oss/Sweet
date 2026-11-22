import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, randomBytes } from '../crypto';
import { acceptPin, checkPins, keyFingerprint } from './pins';

beforeAll(initCrypto);

describe('key pinning', () => {
  it('fingerprints differ when either key differs', () => {
    const s = randomBytes(32);
    const h = randomBytes(64);
    expect(keyFingerprint(s, h)).toBe(keyFingerprint(s, h));
    expect(keyFingerprint(randomBytes(32), h)).not.toBe(keyFingerprint(s, h));
    expect(keyFingerprint(s, randomBytes(64))).not.toBe(keyFingerprint(s, h));
  });

  it('first sight pins; same keys pass; changed keys are reported and NOT replaced', () => {
    let r = checkPins({}, { sara: 'aa' });
    expect(r).toEqual({ pins: { sara: 'aa' }, changed: [] });
    r = checkPins(r.pins, { sara: 'aa', ali: 'bb' });
    expect(r).toEqual({ pins: { sara: 'aa', ali: 'bb' }, changed: [] });
    r = checkPins(r.pins, { sara: 'zz' });
    expect(r.changed).toEqual(['sara']);
    expect(r.pins.sara).toBe('aa');
    expect(acceptPin(r.pins, 'sara', 'zz').sara).toBe('zz');
  });
});
