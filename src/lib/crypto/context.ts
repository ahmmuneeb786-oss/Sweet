// "Where does this piece of junk belong?"
//
// Every encryption and signature is tied to a context: what it is for and
// exactly where it lives (e.g. purpose "msg.body", parts [chatId, messageId]).
// Opening with a different context fails. So the server can't move one
// message's junk into another message, another chat or another user, and a
// signature made for one job can't be replayed for a different job.
import { CryptoError } from './errors';
import { encodeParts, utf8 } from './bytes';

declare const ctxBrand: unique symbol;
/** Opaque, already-encoded context. Build it with ctx(). */
export type Ctx = Uint8Array & { readonly [ctxBrand]: true };

const PURPOSE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * ctx('msg.body', chatId, messageId)
 * purpose: lowercase name of the job (letters, digits, . _ -)
 * parts: the exact place (ids, field names). Order matters.
 */
export function ctx(purpose: string, ...parts: (string | number)[]): Ctx {
  if (!PURPOSE_RE.test(purpose)) throw new CryptoError('BAD_INPUT', 'Bad context purpose');
  const encoded = parts.map((p) => {
    if (typeof p === 'number') {
      if (!Number.isSafeInteger(p)) throw new CryptoError('BAD_INPUT', 'Context numbers must be safe integers');
      return utf8(`#${p}`); // "#5" so the number 5 and the text "5" differ
    }
    if (typeof p !== 'string') throw new CryptoError('BAD_INPUT', 'Context parts must be strings or numbers');
    return utf8(`$${p}`);
  });
  return encodeParts(utf8('sweet/ctx/v1'), utf8(purpose), ...encoded) as Ctx;
}
