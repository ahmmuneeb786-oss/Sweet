// 3e-d-2: hardware phone check (key attestation). The phone's chip signs a
// statement about the phone; the sweet-id server checks it against Google's
// pinned public root keys (supabase/functions/sweet-id/attestation.ts).
//   red    = proven unsafe (unlocked bootloader, modified system, not the real
//            Sweet, leaked chip key) → Candy Key actions are blocked here
//   yellow = couldn't prove anything (old phone, software only…) → allowed
//   green  = the chip vouches for this phone → allowed
//   none   = not a phone (website / PC): no chip check exists there
// Nothing about the result is stored, on the phone or on the server.
import { supabase } from '../supabase';
import { attestationChain, integrityChecksAvailable } from '../native/integrity';
import { call, SweetIdError } from './client';

export type TrustLevel = 'green' | 'yellow' | 'red' | 'none';
export interface TrustResult {
  level: TrustLevel;
  reasons: string[];
  passId?: string;
}

/** Plain words for the reasons a phone is 🔴. */
export const TRUST_REASON_TEXT: Record<string, string> = {
  bootloader_unlocked: 'its bootloader is unlocked',
  system_modified: 'its system has been modified',
  not_genuine_app: 'this copy of Sweet isn’t the real one',
  revoked_key: 'its security chip uses a key that Google lists as leaked',
  test_red: 'test mode: the server was told to treat this phone as unsafe',
};

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function token(signedIn: boolean): Promise<string | undefined> {
  if (!signedIn) return undefined;
  return (await supabase.auth.getSession()).data.session?.access_token ?? undefined;
}

/** Asks this phone's chip + the server. Throws SweetIdError('network'…) when it can't ask. */
export async function checkThisPhone(o: { wantPass?: boolean; signedIn?: boolean } = {}): Promise<TrustResult> {
  if (!integrityChecksAvailable()) return { level: 'none', reasons: [] };
  const t = await token(o.signedIn !== false);
  const ch = await call<{ challengeId: string; challenge: string }>('attest-challenge', {}, t);
  const chain = await attestationChain(fromB64url(ch.challenge));
  const r = await call<TrustResult>('attest-verify', { challengeId: ch.challengeId, chain, wantPass: o.wantPass !== false }, t);
  return { level: r.level, reasons: Array.isArray(r.reasons) ? r.reasons : [], passId: r.passId };
}

/** A one-time pass for an action the server guards (new Candy Key, recovery on a phone).
 * undefined = not a phone (no pass needed). Throws SweetIdError('phone_unsafe') on a 🔴 phone. */
export async function attestPassForAction(o: { signedIn?: boolean } = {}): Promise<string | undefined> {
  if (!integrityChecksAvailable()) return undefined;
  const r = await checkThisPhone({ wantPass: true, signedIn: o.signedIn });
  if (r.level === 'red' || !r.passId) throw new SweetIdError('phone_unsafe', { reasons: r.reasons });
  return r.passId;
}
