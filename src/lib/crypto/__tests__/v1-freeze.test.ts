// Format freeze: data locked by today's code must open with every future
// version of Sweet. This is the guard against "a bug locks data forever".
// Signatures and Argon2 are deterministic, so their exact bytes are checked too.
import { beforeAll, describe, expect, it } from 'vitest';
import { initCrypto } from '../sodium';
import { ctx } from '../context';
import { openDataText, readEnvelopeHeader } from '../envelope';
import { openSealed } from '../hybrid';
import { sign, signingKeyPairFromSeed, verify } from '../sign';
import { decodeArgon2Params, stretchSecret } from '../kdf';
import { fromHex, fromUtf8, toHex, utf8 } from '../bytes';
import { V1 } from './v1-fixtures';

beforeAll(initCrypto);

const KEY = fromHex('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
const HYBRID_SK = { x25519: fromHex('a0'.repeat(32)), mlkemSeed: fromHex('b1'.repeat(64)) };
const SIGN_SEED = fromHex('c2'.repeat(32));

describe('v1 formats stay readable forever', () => {
  it('secret-key envelope', () => {
    const env = fromHex(V1.data);
    expect(Array.from(readEnvelopeHeader(env).keyId)).toEqual([0, 1]);
    expect(openDataText(KEY, env, ctx('msg.body', 'chat-1', 'msg-1'))).toBe('Sweet v1 🍬');
  });

  it('hybrid sealed envelope', () => {
    expect(fromUtf8(openSealed(HYBRID_SK, fromHex(V1.sealed), ctx('chat-key', 'chat-1', 1)))).toBe('chat key v1');
  });

  it('signature (exact bytes)', () => {
    const c = ctx('device-list', 'user-1');
    expect(toHex(sign(SIGN_SEED, c, utf8('devices v1')))).toBe(V1.sig);
    expect(verify(signingKeyPairFromSeed(SIGN_SEED).publicKey, c, utf8('devices v1'), fromHex(V1.sig))).toBe(true);
  });

  it('Argon2 settings + key (exact bytes)', () => {
    const p = decodeArgon2Params(fromHex(V1.argonParams));
    expect(p.opsLimit).toBe(2);
    expect(p.memLimitKiB).toBe(19 * 1024);
    expect(toHex(stretchSecret('candy password', p))).toBe(V1.argonKey);
  });
});
