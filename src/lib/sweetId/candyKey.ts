// Candy Key: 12 recovery words (EFF list, 7,776 words -> ~155 bits).
// Never stored anywhere: the user writes them down. Argon2id turns them into
// a master key, split into a LOCK key (opens the account master key's
// server-side lock) and a LOGIN key (proves to the server that the user
// has the words, for Candy-Key logins and recovery in step 2e).
import { deriveKey, initCrypto, randomBytes, wipe, type Argon2Params } from '../crypto';
import { stretchSecretAsync } from '../crypto/argon2';

export const CANDY_KEY_WORDS = 12;

async function wordList(): Promise<readonly string[]> {
  return (await import('./wordlist')).WORDS;
}

/** Uniformly random index below n (no modulo bias). */
function uniform(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  for (;;) {
    const b = randomBytes(4);
    const v = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    if (v < limit) return v % n;
  }
}

export async function generateCandyKey(): Promise<string[]> {
  await initCrypto();
  const words = await wordList();
  return Array.from({ length: CANDY_KEY_WORDS }, () => words[uniform(words.length)]);
}

/** Typed words -> the exact 12 list words, or null if anything is off.
 * Forgiving about spaces, capitals and line breaks; strict about the words. */
export async function parseCandyKey(input: string): Promise<string[] | null> {
  const words = candyKeyTokens(input);
  if (words.length !== CANDY_KEY_WORDS) return null;
  const list = new Set(await wordList());
  return words.every((w) => list.has(w)) ? words : null;
}

/** Splits typed or pasted text into words. Forgiving about spaces, commas,
 * capitals, line breaks and the numbers from "Copy all 12 words" ("1. word"). */
export function candyKeyTokens(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[\s,;]+/)
    .map((t) => t.replace(/^\d+[.)]?/, ''))
    .filter(Boolean);
}

/** Words that aren't on the list (to point at typos). */
export async function unknownWords(input: string): Promise<string[]> {
  const list = new Set(await wordList());
  return candyKeyTokens(input).filter((w) => !list.has(w));
}

/** The whole word list (for the Candy Key box's live checks). */
export async function candyWordSet(): Promise<Set<string>> {
  return new Set(await wordList());
}

export async function candyKeys(words: string[], params: Argon2Params) {
  await initCrypto();
  const master = await stretchSecretAsync(words.join(' '), params, 32);
  try {
    return { lockKey: deriveKey(master, 'candy-lock'), loginKey: deriveKey(master, 'candy-login') };
  } finally {
    wipe(master);
  }
}
