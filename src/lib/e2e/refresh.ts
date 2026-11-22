// "Refresh keys" (3e-a): makes a fresh chat key right now. Messages from now on
// use it; earlier ones keep their old key. Once per hour per chat (any member),
// enforced by the server (trigger chat_key_epoch_rules, built in 3a).
import { wipe } from '../crypto';
import { E2eError, createEpoch, lastRefresh } from './keyring';
import { REFRESH_COOLDOWN_MS, cooldownLeft } from './keys';
import { chatMembers, requireReadyChat, resetSendState } from './messages';

export interface RefreshStatus {
  /** Last time anyone in this chat pressed Refresh keys (ms), or null. */
  last: number | null;
  /** How long until it can be pressed again (0 = now). */
  waitMs: number;
}

// Last refresh time per chat, kept on the device (offline-first rule).
const lrKey = (me: string) => `sweet.e2e.lr.${me}`;
function loadLr(me: string): Record<string, number | null> {
  try {
    const v = JSON.parse(localStorage.getItem(lrKey(me)) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function saveLr(me: string, chatId: string, last: number | null) {
  try {
    const all = loadLr(me);
    all[chatId] = last;
    localStorage.setItem(lrKey(me), JSON.stringify(all));
  } catch {
    /* storage blocked */
  }
}

const statusOf = (last: number | null): RefreshStatus => ({ last, waitMs: cooldownLeft(last, REFRESH_COOLDOWN_MS, Date.now()) });

/** The saved status, or null if this chat was never checked on this device. */
export function cachedRefreshStatus(me: string, chatId: string): RefreshStatus | null {
  const all = loadLr(me);
  return chatId in all ? statusOf(all[chatId]) : null;
}

/** Asks the server (and saves the answer). */
export async function refreshStatus(me: string, chatId: string): Promise<RefreshStatus> {
  const last = await lastRefresh(chatId);
  saveLr(me, chatId, last);
  return statusOf(last);
}

/** Throws E2eError('cooldown') inside the hour, 'member_not_ready' in a
 * waiting chat, or the server's reason. */
export async function refreshChatKeys(me: string, chatId: string): Promise<void> {
  await requireReadyChat(me, chatId);
  const members = await chatMembers(chatId, true);
  try {
    const { key } = await createEpoch(me, chatId, members, 'refresh');
    wipe(key);
    saveLr(me, chatId, Date.now());
  } catch (e) {
    // Someone made a new key at the very same moment: the chat has fresh keys anyway.
    if (!(e instanceof E2eError && e.code === 'race')) throw e;
  } finally {
    // My next message picks up the newest key.
    resetSendState(chatId);
  }
}

/** "38 min", "2 h", "3 days": for the button's texts. */
export function shortDuration(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? '1 day' : `${d} days`;
}
