// Candy Check + key-change warnings (3e-b): what the chat screen needs to know
// about the other person's account keys.
//
// - changed: the server now hands out different account keys for them than
//   the ones this device pinned (trust on first use, pins.ts). Either they
//   reset their keys, or someone is trying to listen in. Until the user
//   accepts or checks, the chat shows a warning bar (sending still works:
//   owner's Q-3e-b-1 = a).
// - checked: the user compared the Candy Check code and said "It matches"
//   for exactly these keys (this device only).
import { encodeHybridPublicKey } from '../crypto';
import { publicKeys } from './keyring';
import { acceptPin, keyFingerprint, loadPins, savePins } from './pins';
import { candyCode, isChecked, markChecked, type CandyChecks, type CandyCode } from './candyCheck';

export interface ContactSecurity {
  userId: string;
  /** fingerprint of the keys the server gives NOW */
  fp: string;
  code: CandyCode;
  changed: boolean;
  checked: boolean;
  checkedAt: number | null;
}

const checksKey = (me: string) => `sweet.e2e.checked.${me}`;

function loadChecks(me: string): CandyChecks {
  try {
    const v = JSON.parse(localStorage.getItem(checksKey(me)) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function saveChecks(me: string, c: CandyChecks) {
  try {
    localStorage.setItem(checksKey(me), JSON.stringify(c));
  } catch {
    /* storage blocked: the ✅ is just not remembered */
  }
}

// The last answer per contact, kept on the device (offline-first rule): the
// code and the warning show at once, also offline. Public data only.
type SavedSecurity = { fp: string; code: CandyCode; changed: boolean };
const savedKey = (me: string) => `sweet.e2e.sec.${me}`;

function loadSaved(me: string): Record<string, SavedSecurity> {
  try {
    const v = JSON.parse(localStorage.getItem(savedKey(me)) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function withChecks(me: string, userId: string, s: SavedSecurity): ContactSecurity {
  const checks = loadChecks(me);
  const checked = !s.changed && isChecked(checks, userId, s.fp);
  return { userId, fp: s.fp, code: s.code, changed: s.changed, checked, checkedAt: checked ? checks[userId].at : null };
}

/** The last known key state of this contact, or null if never checked here. */
export function cachedContactSecurity(me: string, otherId: string): ContactSecurity | null {
  const s = loadSaved(me)[otherId];
  // An entry saved before the code changed shape (6 digits) is ignored until refreshed online.
  return s && typeof s.code?.text === 'string' ? withChecks(me, otherId, s) : null;
}

function save(me: string, otherId: string, s: SavedSecurity | null) {
  try {
    const all = loadSaved(me);
    if (s) all[otherId] = s;
    else delete all[otherId];
    localStorage.setItem(savedKey(me), JSON.stringify(all));
  } catch {
    /* storage blocked: just not remembered */
  }
}

/** null = they have no keys yet (unactivated). Throws when offline. */
export async function contactSecurity(me: string, otherId: string): Promise<ContactSecurity | null> {
  const keys = await publicKeys(me, [me, otherId]);
  const mine = keys.get(me);
  const theirs = keys.get(otherId);
  if (!mine || !theirs) {
    save(me, otherId, null);
    return null;
  }
  const theirHybrid = encodeHybridPublicKey(theirs.hybridPub);
  const fp = keyFingerprint(theirs.signPub, theirHybrid);
  const code = candyCode(
    { signPub: mine.signPub, hybridPub: encodeHybridPublicKey(mine.hybridPub) },
    { signPub: theirs.signPub, hybridPub: theirHybrid },
  );
  const s: SavedSecurity = { fp, code, changed: theirs.keyChanged };
  save(me, otherId, s);
  return withChecks(me, otherId, s);
}

/** "Accept the new keys": they become the pinned ones (the ✅ is not given). */
export function acceptNewKeys(me: string, otherId: string, fp: string): void {
  savePins(me, acceptPin(loadPins(me), otherId, fp));
  const s = loadSaved(me)[otherId];
  if (s && s.fp === fp) save(me, otherId, { ...s, changed: false });
}

/** "It matches ✅": the code proved these exact keys are right, so they're
 * also accepted if they had changed. */
export function confirmCandyMatch(me: string, otherId: string, fp: string): void {
  acceptNewKeys(me, otherId, fp);
  saveChecks(me, markChecked(loadChecks(me), otherId, fp, Date.now()));
}
