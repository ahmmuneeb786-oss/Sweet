import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto, randomBytes } from '../crypto';
import { CANDY_EMOJI, candyCode, isChecked, markChecked } from './candyCheck';

beforeAll(initCrypto);

const side = () => ({ signPub: randomBytes(32), hybridPub: randomBytes(1216) });

describe('Candy Check code', () => {
  it('the emoji list has exactly 64 different emoji', () => {
    expect(CANDY_EMOJI.length).toBe(64);
    expect(new Set(CANDY_EMOJI).size).toBe(64);
  });

  it('both phones get the same code (order does not matter)', () => {
    const a = side();
    const b = side();
    expect(candyCode(a, b)).toEqual(candyCode(b, a));
  });

  it('shape: 6 emoji from the list + 10 characters with - or _ in the middle', () => {
    const seps = new Set<string>();
    for (let n = 0; n < 40; n++) {
      const c = candyCode(side(), side());
      expect(c.emoji).toHaveLength(6);
      for (const e of c.emoji) expect(CANDY_EMOJI).toContain(e);
      expect(c.text).toMatch(/^[a-z0-9]{5}[-_][a-z0-9]{5}$/);
      seps.add(c.text[5]);
    }
    expect(seps.size).toBe(2); // both marks show up
  });

  it('a swapped key gives a different code', () => {
    const a = side();
    const b = side();
    const fake = side();
    expect(candyCode(a, b)).not.toEqual(candyCode(a, fake));
    // changing only the hybrid key changes it too
    expect(candyCode(a, b)).not.toEqual(candyCode(a, { ...b, hybridPub: randomBytes(1216) }));
  });
});

describe('"It matches" memory', () => {
  it('counts only while the keys stay the same', () => {
    const checks = markChecked({}, 'sara', 'fp1', 1);
    expect(isChecked(checks, 'sara', 'fp1')).toBe(true);
    expect(isChecked(checks, 'sara', 'fp2')).toBe(false); // keys changed: ✅ gone
    expect(isChecked(checks, 'ali', 'fp1')).toBe(false);
    expect(isChecked(checks, 'sara', null)).toBe(false);
  });
});
