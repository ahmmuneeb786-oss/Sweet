import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initCrypto, generateHybridKeyPair } from '../crypto';
import { newEpochKey } from './keys';

// Real-shaped ids: a direct chat id is TWO user ids joined (73 characters).
const ME = '11111111-1111-4111-8111-111111111111';
const SARA = '22222222-2222-4222-8222-222222222222';
const CHAT = `${ME}_${SARA}`;
const DEV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DAY = 24 * 60 * 60 * 1000;

const h = vi.hoisted(() => ({
  latest: null as null | { epoch: number; createdAt: number; members: string[] },
  membersQueries: 0,
}));

vi.mock('../supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          is: async () => {
            h.membersQueries++;
            return { data: [{ user_id: ME }, { user_id: SARA }], error: null };
          },
        }),
      }),
    }),
  },
}));
vi.mock('./keyring', () => ({
  E2eError: class extends Error {
    code: string;
    constructor(code: string, msg?: string) { super(msg ?? code); this.code = code; }
  },
  createEpoch: vi.fn(),
  deviceSigningKey: vi.fn(async () => ({ deviceId: DEV, seed: new Uint8Array(32) })),
  latestEpoch: vi.fn(async () => h.latest),
  onWipeKeys: vi.fn(),
  trackChain: (c: unknown) => c,
  publicKeys: vi.fn(async (_me: string, ids: string[]) => {
    const m = new Map();
    for (const id of ids) {
      m.set(id, { userId: id, signPub: new Uint8Array(32), hybridPub: generateHybridKeyPair().publicKey, devices: [], keyChanged: false });
    }
    return m;
  }),
  openEpochKey: vi.fn(async () => newEpochKey()),
}));

import { createEpoch, openEpochKey } from './keyring';
import { warmUpSending } from './messages';

beforeAll(async () => {
  await initCrypto();
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    },
  });
});

let n = 0;
beforeEach(() => {
  vi.clearAllMocks();
  h.membersQueries = 0;
  n++;
});

// Each test uses its own chat id (the warm-up remembers chats for 20 s).
const chat = () => `${ME}_${SARA.slice(0, 35)}${String(n).padStart(1, '0')}`.slice(0, 73).padEnd(73, '0');

describe('warmUpSending (#40)', () => {
  it('the test chat id has the real 73-character shape', () => {
    expect(CHAT.length).toBe(73);
    expect(chat().length).toBe(73);
  });

  it('with a fresh chat key it opens the key ahead of time and makes nothing new', async () => {
    h.latest = { epoch: 3, createdAt: Date.now() - 1000, members: [ME, SARA].sort() };
    await warmUpSending(ME, chat());
    expect(openEpochKey).toHaveBeenCalledTimes(1);
    expect(createEpoch).not.toHaveBeenCalled();
  });

  it('NEVER makes a chat key just for warming up: no key yet', async () => {
    h.latest = null;
    await warmUpSending(ME, chat());
    expect(createEpoch).not.toHaveBeenCalled();
    expect(openEpochKey).not.toHaveBeenCalled();
  });

  it('NEVER makes a chat key just for warming up: the key is older than 24 h', async () => {
    h.latest = { epoch: 3, createdAt: Date.now() - DAY - 1000, members: [ME, SARA].sort() };
    await warmUpSending(ME, chat());
    expect(createEpoch).not.toHaveBeenCalled();
    expect(openEpochKey).not.toHaveBeenCalled();
  });

  it('NEVER makes a chat key just for warming up: the members changed', async () => {
    h.latest = { epoch: 3, createdAt: Date.now() - 1000, members: [ME] };
    await warmUpSending(ME, chat());
    expect(createEpoch).not.toHaveBeenCalled();
  });

  it('asks again at most once per 20 s per chat, and never throws', async () => {
    h.latest = { epoch: 3, createdAt: Date.now() - 1000, members: [ME, SARA].sort() };
    const c = chat();
    await warmUpSending(ME, c);
    const first = h.membersQueries;
    await warmUpSending(ME, c);
    await warmUpSending(ME, c);
    expect(h.membersQueries).toBe(first);
    h.latest = null;
    await expect(warmUpSending(ME, chat())).resolves.toBeUndefined();
  });
});
