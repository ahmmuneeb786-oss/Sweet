// The Candy Match crypto, end to end without the network: the new device's
// hello is readable only by the account's identity key, and the master key
// sealed by the phone opens only on the device that made the request.
import { describe, expect, it } from 'vitest';
import {
  ctx, decodeHybridPublicKey, encodeHybridPublicKey, fromUtf8, generateHybridKeyPair, generateKey,
  initCrypto, openSealed, randomBytes, sealTo, toHex, utf8,
} from '../../crypto';
import { candiesFor, candyCommit } from '../../../../supabase/functions/sweet-id/logic';

describe('Candy Match crypto', () => {
  it('hello -> candies -> sealed master key, and nothing opens in the wrong place', async () => {
    await initCrypto();
    const user = 'user-1';
    const req = 'req-1';
    const identity = generateHybridKeyPair(); // the account's identity key (phones can open it)
    const device = generateHybridKeyPair(); // the new device's key
    const devPub = encodeHybridPublicKey(device.publicKey);
    const dn = randomBytes(32);
    const commit = await candyCommit(devPub, dn);

    // hello: only the identity key opens it, only for this request
    const hello = sealTo(identity.publicKey, utf8(JSON.stringify({ name: 'Chrome on Windows' })), ctx('candy-match.hello', req));
    expect(JSON.parse(fromUtf8(openSealed(identity.secretKey, hello, ctx('candy-match.hello', req)))).name).toBe('Chrome on Windows');
    expect(() => openSealed(device.secretKey, hello, ctx('candy-match.hello', req))).toThrow();
    expect(() => openSealed(identity.secretKey, hello, ctx('candy-match.hello', 'req-2'))).toThrow();

    // phone nonce, reveal, candies agree
    const pn = randomBytes(32);
    expect(await candyCommit(devPub, dn)).toBe(commit);
    const onDevice = await candiesFor(devPub, dn, pn);
    const onPhone = await candiesFor(devPub, dn, pn);
    expect(onPhone).toEqual(onDevice);

    // master key travels sealed to the device key
    const ark = generateKey();
    const sealed = sealTo(decodeHybridPublicKey(devPub), ark, ctx('ark.device-transfer', user, req));
    expect(toHex(openSealed(device.secretKey, sealed, ctx('ark.device-transfer', user, req)))).toBe(toHex(ark));
    expect(() => openSealed(identity.secretKey, sealed, ctx('ark.device-transfer', user, req))).toThrow();
    expect(() => openSealed(device.secretKey, sealed, ctx('ark.device-transfer', user, 'req-2'))).toThrow();
  });
});
