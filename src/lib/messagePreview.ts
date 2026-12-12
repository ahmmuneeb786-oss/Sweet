// Turns the last message of a chat into the short preview line shown under
// the name in the chat list. Kept in one place so the chat list, the cache,
// and the realtime handlers all label messages identically.

export interface PreviewMessage {
  content?: string | null;
  type?: string | null;
  is_deleted?: boolean | null;
  created_at?: string | null;
}

import { parseLegacyLocation } from './map/geo';

const EMPTY = 'No messages yet... 👋';

export function formatMessagePreview(msg: PreviewMessage | null | undefined): string {
  // Nothing has ever been sent in this chat.
  if (!msg || (!msg.content && !msg.type && !msg.created_at)) return EMPTY;

  // A deleted message wins over whatever its old content was.
  if (msg.is_deleted) return '🚫 Deleted message';

  const content = (msg.content ?? '').trim();

  switch (msg.type) {
    case 'sweet_device_request':
      // content is only a request id: never show it as text
      return '🔐 Sign-in request';
    case 'sweet_recovery_alert':
      return '⚠️ Account recovery started';
    case 'sweet_approval_request':
      return '🔐 Password change request';
    case 'e2e':
      // an encrypted message this device couldn't open
      return '🔒 Message';
    case 'gif':
      return '🎞️ GIF';
    case 'image':
      return content ? `📷 ${content}` : '📷 Photo';
    case 'video':
    case 'video_note':
      return content ? `🎥 ${content}` : '🎥 Video';
    case 'voice':
      return '🎤 Voice message';
    case 'theme_change':
      // content is the new theme's label, e.g. "💖 Best Friend".
      return `🎨 Theme changed to ${content || 'Default'}`;
    case 'file':
    case 'doc':
      return content ? `📎 ${content}` : '📎 File';
    case 'location':
      return '📍 Location';
    default:
      // 'text' (and anything unknown). Old location messages (before Phase 4
      // A1) were text with a Google link: only that EXACT format is labelled
      // (any other text containing "maps" is just text).
      if (parseLegacyLocation(content)) return '📍 Location';
      return content || EMPTY;
  }
}
