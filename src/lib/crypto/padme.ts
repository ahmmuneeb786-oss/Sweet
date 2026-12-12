// Size classes for locked files (Padmé, Nikitin et al. 2019).
// The server can see how big a stored file is. Rounding every length UP to the
// next "class" (only the top few bits of the number are kept) hides the exact
// size and blurs the rough size, for at most ~12% extra storage (less for big
// files). The class depends only on the length, so it leaks nothing else.

/** Smallest padded plaintext size, so tiny files all look the same. */
export const MIN_PADDED_BYTES = 1024;

/** Padmé: smallest allowed size >= length. Works for any integer up to 2^53. */
export function padme(length: number): number {
  if (!Number.isSafeInteger(length) || length < 0) throw new RangeError('Bad length');
  if (length < 2) return length;
  let e = Math.floor(Math.log2(length));
  // Math.log2 can be off by one right at powers of two; fix it exactly.
  while (2 ** (e + 1) <= length) e++;
  while (2 ** e > length) e--;
  const s = Math.floor(Math.log2(e)) + 1;
  const unit = 2 ** (e - s);
  return Math.ceil(length / unit) * unit;
}

/** The padded size of the plain bytes of a locked file (includes the 8-byte length field). */
export function paddedPlainSize(plainBytesIncludingLengthField: number): number {
  return Math.max(MIN_PADDED_BYTES, padme(plainBytesIncludingLengthField));
}
