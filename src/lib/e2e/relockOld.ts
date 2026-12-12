// 3c-d: when an account activates, everything it sent BEFORE activation gets
// encrypted (owner's decision P3-2). This phone re-locks each of its own old
// plain-text messages with the normal chat key + chain, and the server's plain
// text is replaced by the locked bytes. Same id, time and order; not "edited".
//
// Only MY OWN messages: real users can't message an unactivated account, and
// another unactivated account's messages are re-locked when THAT one activates.
// A chat whose other member still isn't activated can't be locked yet (no keys):
// it's left and retried on a later app open. Small batches, idle time only, so
// low-end phones never freeze.
import { supabase } from '../supabase';
import { chatE2eState, messageFields, OFFICIAL_CHAT_PREFIX, resetE2eCaches } from './messages';

const doneKey = (me: string) => `sweet.e2e.relocked.${me}`;
const BATCH = 20;

interface OldRow {
  id: string;
  chat_id: string;
  content: string | null;
  type: string;
  reply_to_id: string | null;
  file_name: string | null;
}

const idle = () =>
  new Promise<void>((resolve) => {
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
    if (w.requestIdleCallback) w.requestIdleCallback(() => resolve(), { timeout: 2000 });
    else setTimeout(resolve, 200);
  });

let running = false;

/** Re-locks my old plain-text messages. Safe to call on every app open: it
 * stops checking for good once nothing is left. Returns how many were locked. */
export async function relockMyOldMessages(me: string, opts: { justActivated?: boolean } = {}): Promise<number> {
  if (running || !navigator.onLine) return 0;
  if (!opts.justActivated && localStorage.getItem(doneKey(me)) === '1') return 0;
  running = true;
  let locked = 0;
  try {
    if (opts.justActivated) resetE2eCaches(); // "not activated" / "no keys" answers cached before activation
    const blocked = new Set<string>(); // chats that can't be locked yet
    for (let round = 0; round < 50; round++) {
      let q = supabase
        .from('messages')
        .select('id, chat_id, content, type, reply_to_id, file_name')
        .eq('sender_id', me)
        .is('enc', null)
        .eq('is_deleted', false)
        .neq('type', 'theme_change')
        .not('chat_id', 'like', `${OFFICIAL_CHAT_PREFIX}%`)
        .order('created_at', { ascending: true })
        .limit(BATCH);
      if (blocked.size) q = q.not('chat_id', 'in', `(${[...blocked].map((c) => `"${c}"`).join(',')})`);
      const { data, error } = await q;
      if (error) return locked;
      const rows = (data ?? []) as OldRow[];
      if (!rows.length) break;

      for (const r of rows) {
        if (blocked.has(r.chat_id)) continue;
        const state = await chatE2eState(me, r.chat_id);
        if (state.kind !== 'ready') {
          blocked.add(r.chat_id);
          continue;
        }
        try {
          const fields = await messageFields(me, r.chat_id, r.id, {
            type: r.type,
            content: r.content,
            replyToId: r.reply_to_id,
            fileName: r.file_name,
            mediaUrl: null, // GIFs are gone; unactivated accounts can't send media (the server column is going away, 4f)
          });
          // .is('enc', null): never overwrite a row another of my devices just locked.
          const { error: e2 } = await supabase.from('messages').update(fields).eq('id', r.id).eq('sender_id', me).is('enc', null);
          if (e2) blocked.add(r.chat_id);
          else locked++;
        } catch {
          blocked.add(r.chat_id); // try this chat again next time
        }
      }
      await idle(); // let the screen breathe between batches
    }
    if (blocked.size === 0) localStorage.setItem(doneKey(me), '1');
    return locked;
  } finally {
    running = false;
  }
}
