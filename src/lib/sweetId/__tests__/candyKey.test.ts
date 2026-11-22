import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { WORDS } from '../wordlist';
import { generateCandyKey, parseCandyKey, unknownWords, CANDY_KEY_WORDS } from '../candyKey';

describe('Candy Key word list', () => {
  it('is the exact EFF large list (7,776 unique words, same fingerprint)', () => {
    expect(WORDS.length).toBe(7776);
    expect(new Set(WORDS).size).toBe(7776);
    // Rebuild the original file and compare its sha256 with EFF's published file.
    const dice = (i: number) => {
      let n = i;
      let s = '';
      for (let d = 0; d < 5; d++) {
        s = String((n % 6) + 1) + s;
        n = Math.floor(n / 6);
      }
      return s;
    };
    const file = WORDS.map((w, i) => `${dice(i)}\t${w}`).join('\n') + '\n';
    expect(createHash('sha256').update(file).digest('hex')).toBe('addd35536511597a02fa0a9ff1e5284677b8883b83e986e43f15a3db996b903e');
  });
});

describe('Candy Key', () => {
  it('makes 12 list words, different every time', async () => {
    const a = await generateCandyKey();
    const b = await generateCandyKey();
    expect(a.length).toBe(CANDY_KEY_WORDS);
    expect(a.every((w) => WORDS.includes(w))).toBe(true);
    expect(a.join(' ')).not.toBe(b.join(' '));
  });

  it('reads typed words forgivingly but strictly', async () => {
    const k = await generateCandyKey();
    expect(await parseCandyKey(k.join(' '))).toEqual(k);
    expect(await parseCandyKey('  ' + k.join('\n').toUpperCase() + '  ')).toEqual(k);
    expect(await parseCandyKey(k.slice(0, 11).join(' '))).toBeNull();
    expect(await parseCandyKey([...k.slice(0, 11), 'notaword'].join(' '))).toBeNull();
    expect(await unknownWords(`${k[0]} notaword`)).toEqual(['notaword']);
  });

  it('uses every word over many draws (no obvious bias)', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) for (const w of await generateCandyKey()) seen.add(w);
    // 24,000 draws from 7,776 words: expect ~95% coverage if uniform
    expect(seen.size).toBeGreaterThan(7000);
  });
});

describe('pasting a copied Candy Key', () => {
  it('reads the numbered list from "Copy all 12 words"', async () => {
    const k = await generateCandyKey();
    const copied = k.map((w, i) => `${i + 1}. ${w}`).join('\n');
    expect(await parseCandyKey(copied)).toEqual(k);
    expect(await parseCandyKey(k.map((w, i) => `${i + 1}) ${w}`).join(', '))).toEqual(k);
  });
});
