// Pure rules for the rooted / modified phone check (3e-d-1). No storage, no
// native calls: tested in integrityRules.test.ts. Runtime: integrity.ts.

export const FINDING_KINDS = [
  'su',
  'root_app',
  'hooking',
  'debugger',
  'test_keys',
  'debuggable_system',
  'bootloader_unlocked',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** Plain words for each finding (owner's rule: explain, never just "error"). */
export const FINDING_TEXT: Record<FindingKind, { title: string; detail: string }> = {
  su: {
    title: 'Root access (su)',
    detail: 'This phone has a "su" program, which lets apps take full control of the phone.',
  },
  root_app: {
    title: 'A root manager app',
    detail: 'A root manager (like Magisk, KernelSU or SuperSU) is installed on this phone.',
  },
  hooking: {
    title: 'A hooking tool',
    detail: 'A tool that can change how apps behave from the inside (like Frida, Xposed or LSPosed) is active or installed.',
  },
  debugger: {
    title: 'A debugger is attached',
    detail: 'A debugging tool is connected to Sweet right now and could read what Sweet is doing.',
  },
  test_keys: {
    title: 'A modified system',
    detail: 'This phone runs a system signed with public test keys, so it is not the maker’s original system.',
  },
  debuggable_system: {
    title: 'System debug mode',
    detail: 'The whole phone system is in debug mode, which makes it easier for apps to look inside other apps.',
  },
  bootloader_unlocked: {
    title: 'Unlocked bootloader',
    detail: 'The bootloader is unlocked, so the phone can no longer prove its system is untouched.',
  },
};

/** Keeps only known kinds, without duplicates, in a fixed order. */
export function cleanKinds(raw: unknown): FindingKind[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set(raw.filter((k): k is FindingKind => (FINDING_KINDS as readonly string[]).includes(k as string)));
  return FINDING_KINDS.filter((k) => set.has(k));
}

export interface IntegrityView {
  /** Everything currently found. */
  kinds: FindingKind[];
  /** Found but not covered by the "Rooted device" switch → the warning shows (Q-3e-d-3). */
  unacked: FindingKind[];
  /** The switch is on for everything currently found. */
  switchOn: boolean;
  /** Protective mode: on whenever anything is found, switch or not. */
  protective: boolean;
}

export function integrityView(found: FindingKind[], acked: FindingKind[]): IntegrityView {
  const kinds = cleanKinds(found);
  const ack = new Set(cleanKinds(acked));
  const unacked = kinds.filter((k) => !ack.has(k));
  return { kinds, unacked, switchOn: kinds.length > 0 && unacked.length === 0, protective: kinds.length > 0 };
}

/** What the switch remembers after a new check. Nothing found any more (phone
 * un-rooted) → forget it, so the warning comes back if root ever returns. */
export function ackAfterCheck(found: FindingKind[], acked: FindingKind[]): FindingKind[] {
  return cleanKinds(found).length ? cleanKinds(acked) : [];
}
