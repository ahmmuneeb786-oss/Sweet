// The keys made at activation must fit together: the Candy Key opens the
// server copy of the master key, and the master key opens the identity secrets.
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../native/biometric', () => ({ wrapLocalSecret: vi.fn(), unwrapLocalSecret: vi.fn() }));
import { createAccountKeys, verifyArk } from '../accountKeys';
import { candyKeys, generateCandyKey } from '../candyKey';
import { ctx, decodeArgon2Params, fromBase64Url, openData, toHex } from '../../crypto';

describe('activation keys', () => {
  it('Candy Key opens the master key; master key opens the identity; wrong ones fail', async () => {
    const user = '11111111-2222-3333-4444-555555555555';
    const words = await generateCandyKey();
    const { ark, payload } = await createAccountKeys(user, words);
    expect(await verifyArk(user, ark, payload.identitySecrets)).toBe(true);

    const params = decodeArgon2Params(fromBase64Url(payload.candyKeyParams));
    const good = await candyKeys(words, params);
    const opened = openData(good.lockKey, fromBase64Url(payload.candyKeyLock), ctx('ark.candy-lock', user));
    expect(toHex(opened)).toBe(toHex(ark));
    expect(toHex(fromBase64Url(payload.candyKeyVerifier))).toBe(toHex(good.loginKey));

    const wrong = await candyKeys(await generateCandyKey(), params);
    expect(() => openData(wrong.lockKey, fromBase64Url(payload.candyKeyLock), ctx('ark.candy-lock', user))).toThrow();
    // the lock is tied to this user: it won't open as someone else's
    expect(() => openData(good.lockKey, fromBase64Url(payload.candyKeyLock), ctx('ark.candy-lock', 'someone-else'))).toThrow();
    expect(await verifyArk(user, new Uint8Array(32), payload.identitySecrets)).toBe(false);
    expect(fromBase64Url(payload.identityHybridPub).length).toBe(1219);
  });
});
