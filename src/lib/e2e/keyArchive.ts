// Key archive packing (3e-c): runs on each of my devices in idle time, at most
// once a day. For every chat: my single sealed key copies older than 7 days
// (never the chat's newest key) are opened and checked, packed into ONE bundle
// sealed to my own account, the bundle is proven to open, and only THEN the
// single copies are deleted. Owner's decision §12.4 A: ~9 MB -> ~1 MB per user
// per year of server storage.
//
// Performance levels: small batches with idle pauses; minimal = 10 keys per
// bundle, otherwise 60. Never runs offline.
import { supabase } from '../supabase';
import { wipe } from '../crypto';
import { openEpochKey, sealMyBundle } from './keyring';
import type { BundleEntry } from './keyBundle';
import { toBase64Url } from '../crypto';

const DAY = 86_400_000;
const lastRunKey = (me: string) => `sweet.e2e.packAt.${me}`;
/** Test switch (PC site, Local Storage): pack keys older than N days instead of 7, on every app open. */
const DEV_AGE_KEY = 'sweet.dev.packAgeDays';

const idle = () =>
  new Promise<void>((resolve) => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
    if (w.requestIdleCallback) w.requestIdleCallback(() => resolve(), { timeout: 3000 });
    else setTimeout(resolve, 300);
  });

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

let running = false;

/** Returns how many single copies were packed. Safe to call on every app open. */
export async function packOldKeys(me: string, opts: { minimal?: boolean } = {}): Promise<number> {
  if (running || !navigator.onLine) return 0;
  let ageDays = 7;
  let devMode = false;
  try {
    const dev = localStorage.getItem(DEV_AGE_KEY);
    if (dev !== null && Number.isFinite(Number(dev)) && Number(dev) >= 0) {
      ageDays = Number(dev);
      devMode = true;
    }
    if (!devMode && Date.now() - Number(localStorage.getItem(lastRunKey(me)) ?? 0) < DAY) return 0;
  } catch {
    /* storage blocked: run with the normal age */
  }
  running = true;
  let packed = 0;
  try {
    const cutoff = Date.now() - ageDays * DAY;
    const perBundle = opts.minimal ? 10 : 60;

    // My single copies (which chats, which epochs).
    const { data: copies, error } = await supabase.from('chat_key_copies').select('chat_id, epoch').eq('user_id', me).limit(5000);
    if (error) return 0;
    const byChat = new Map<string, number[]>();
    for (const c of (copies ?? []) as { chat_id: string; epoch: number }[]) {
      const list = byChat.get(c.chat_id) ?? [];
      list.push(c.epoch);
      byChat.set(c.chat_id, list);
    }

    for (const chatGroup of chunks([...byChat.keys()], 40)) {
      // When each key was made, and each chat's newest key.
      const { data: epochs, error: e2 } = await supabase
        .from('chat_key_epochs')
        .select('chat_id, epoch, created_at')
        .in('chat_id', chatGroup);
      if (e2) continue;
      const madeAt = new Map<string, number>();
      const newest = new Map<string, number>();
      for (const e of (epochs ?? []) as { chat_id: string; epoch: number; created_at: string }[]) {
        madeAt.set(`${e.chat_id}|${e.epoch}`, Date.parse(e.created_at));
        newest.set(e.chat_id, Math.max(newest.get(e.chat_id) ?? 0, e.epoch));
      }

      for (const chatId of chatGroup) {
        const old = (byChat.get(chatId) ?? [])
          .filter((n) => n !== newest.get(chatId) && (madeAt.get(`${chatId}|${n}`) ?? Infinity) < cutoff)
          .sort((a, b) => a - b);
        if (old.length < 2) continue; // packing one copy saves nothing

        for (const group of chunks(old, perBundle)) {
          const entries: BundleEntry[] = [];
          try {
            for (const n of group) {
              try {
                // Checks who made it, its signature and its commit, like reading a message.
                entries.push({ epoch: n, key: await openEpochKey(me, chatId, n) });
              } catch {
                /* this one can't be verified: leave its single copy alone */
              }
            }
            if (entries.length < 2) continue;
            const b = await sealMyBundle(me, chatId, entries); // proven to open
            const { error: e3 } = await supabase
              .from('chat_key_bundles')
              .upsert(
                { chat_id: chatId, user_id: me, from_epoch: b.from, to_epoch: b.to, sealed: toBase64Url(b.sealed) },
                { onConflict: 'chat_id,user_id,from_epoch,to_epoch', ignoreDuplicates: true },
              );
            if (e3) continue; // bundle not saved: keep every single copy
            const { error: e4 } = await supabase
              .from('chat_key_copies')
              .delete()
              .eq('chat_id', chatId)
              .eq('user_id', me)
              .in('epoch', entries.map((e) => e.epoch));
            if (!e4) packed += entries.length;
          } finally {
            for (const e of entries) wipe(e.key);
          }
          await idle(); // let the screen breathe between bundles
        }
      }
    }
    try {
      localStorage.setItem(lastRunKey(me), String(Date.now()));
    } catch {
      /* fine */
    }
    return packed;
  } finally {
    running = false;
  }
}
