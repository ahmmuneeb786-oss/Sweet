// Candy Check (3e-b): a short code both people compare (in person or on a
// call) to be sure nobody swapped keys in the middle.
//
// Made ONLY from both people's PUBLIC account keys, through a one-way hash and
// then shortened, so it reveals nothing about any key (owner's P3-4 condition).
// Both phones get the same code: the two sides are put in a fixed order first.
// Shape (owner, 2026-11-22): 6 sweet emoji + 10 characters (a–z, 0–9) with "-" or "_" in the middle.
import { encodeParts } from '../crypto/bytes';
import { hashParts, toHex } from '../crypto';

/** Exactly 64 sweet emoji: one emoji = 6 bits of the hash. Never reorder or
 * change this list (it would change everyone's codes); a new list needs a new version. */
export const CANDY_EMOJI = [
  '🍬', '🍭', '🍫', '🍩', '🍪', '🎂', '🍰', '🧁',
  '🥧', '🍮', '🍯', '🍦', '🍧', '🍨', '🍡', '🍓',
  '🍒', '🍑', '🍍', '🥭', '🍎', '🍏', '🍐', '🍊',
  '🍋', '🍌', '🍉', '🍇', '🫐', '🥝', '🥥', '🍈',
  '🍅', '🥕', '🌽', '🍿', '🧃', '🥤', '🧋', '☕',
  '🍵', '🍼', '🥛', '🍹', '🍸', '🧇', '🥞', '🥐',
  '🍞', '🥨', '🧀', '🍕', '🍔', '🌮', '🍟', '🍙',
  '🍘', '🍥', '🥮', '🥠', '🎈', '🎁', '🌸', '🌈',
] as const;

export interface CandySide {
  /** account identity signing key (public) */
  signPub: Uint8Array;
  /** account identity hybrid key, encoded (public) */
  hybridPub: Uint8Array;
}

export interface CandyCode {
  emoji: string[];
  /** 10 characters a–z / 0–9 with "-" or "_" in the middle, e.g. "k3x9q-7mzp2" (owner, 2026-11-22) */
  text: string;
}

const CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'; // 36

/**
 * 6 candies (6 bits each) + 10 characters (36 choices each, picked without
 * bias) + the middle mark ("-" or "_", 1 bit): about 88 bits in all, so
 * faking a match by trying keys is out of reach.
 */
export function candyCode(a: CandySide, b: CandySide): CandyCode {
  const sa = encodeParts(a.signPub, a.hybridPub);
  const sb = encodeParts(b.signPub, b.hybridPub);
  const [first, second] = toHex(sa) <= toHex(sb) ? [sa, sb] : [sb, sa];
  let h = hashParts('candy-check', first, second);
  const emoji = Array.from({ length: 6 }, (_, i) => CANDY_EMOJI[h[i] & 63]);
  const sep = h[6] & 1 ? '_' : '-';
  // Characters from the remaining bytes; a byte >= 252 is skipped so every
  // character is equally likely. (Running out is practically impossible;
  // then the hash is extended.)
  const out: string[] = [];
  let i = 7;
  let round = 0;
  while (out.length < 10) {
    if (i >= h.length) {
      h = hashParts('candy-check-more', h, new Uint8Array([++round]));
      i = 0;
    }
    const byte = h[i++];
    if (byte < 252) out.push(CHARS[byte % 36]);
  }
  return { emoji, text: `${out.slice(0, 5).join('')}${sep}${out.slice(5).join('')}` };
}

// ---- "It matches" memory (this device only) ----------------------------------------
// userId -> the key fingerprint that was checked, and when. A check only counts
// while that person's keys are still the same (a key change clears the ✅).
export type CandyChecks = Record<string, { fp: string; at: number }>;

export function isChecked(checks: CandyChecks, userId: string, currentFp: string | null): boolean {
  return !!currentFp && checks[userId]?.fp === currentFp;
}

export function markChecked(checks: CandyChecks, userId: string, fp: string, at: number): CandyChecks {
  return { ...checks, [userId]: { fp, at } };
}
