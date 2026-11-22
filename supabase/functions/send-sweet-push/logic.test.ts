import { describe, expect, it } from 'vitest';
import { messagePayload, messagePreview } from './logic';

describe('push text for encrypted messages (Phase 3, until Phase 6)', () => {
  it('an encrypted message never shows content, even with full preview', () => {
    expect(messagePreview('e2e', null)).toBe('New candy 🍬');
    const p = messagePayload({ peek: 'full', locked: false, senderName: 'Sara', chatId: 'c1', type: 'e2e', content: null, vibrate: [] });
    expect(p.title).toBe('Sara 🍬');
    expect(p.body).toBe('New candy 🍬');
  });

  it('plain messages (unactivated senders, official notices) keep working', () => {
    expect(messagePreview('text', 'hi')).toBe('hi');
    expect(messagePreview('sweet_device_request', null)).toContain('sign-in');
  });
});
