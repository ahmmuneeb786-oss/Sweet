import { supabase } from './supabase';

/**
 * The id of the one-to-one chat between two people (same on both sides).
 */
export function directChatId(a: string, b: string): string {
  const [x, y] = [a, b].sort();
  return `${x}_${y}`;
}

/**
 * Makes sure the one-to-one chat with `other` exists on the server WITH both
 * people in it, and only then returns. Safe to call again and again (existing
 * rows are left alone), and it repairs a half-made chat (chat row but missing
 * members).
 *
 * Why (found 2026-11-28): the Friends list opened the chat first and created
 * it in the background afterwards. A first message sent in that gap was locked
 * for a chat the server didn't know yet; the send failed, the message sat as
 * "Saved" and the friend never got it. Same pattern as ensureSelfChat.
 *
 * Throws if the server refuses (the caller shows an error).
 */
export async function ensureDirectChat(me: string, other: string): Promise<string> {
  const id = directChatId(me, other);

  const { error: chatError } = await supabase
    .from('chats')
    .upsert({ id, type: 'direct', updated_at: new Date().toISOString() }, { onConflict: 'id', ignoreDuplicates: true });
  if (chatError) throw chatError;

  const { error: membersError } = await supabase
    .from('chat_participants')
    .upsert(
      [{ chat_id: id, user_id: me }, { chat_id: id, user_id: other }],
      { onConflict: 'chat_id,user_id', ignoreDuplicates: true },
    );
  if (membersError) throw membersError;

  return id;
}
