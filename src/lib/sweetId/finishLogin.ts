// Last steps for a device that just joined an account (Candy Match approval
// or Candy Key recovery): a phone gets its own fingerprint key, every device
// remembers which device it is, then the session starts.
import { supabase } from '../supabase';
import { biometricSign, biometricStatus, createBiometricKey } from '../native/biometric';
import { registerPhone, type SweetSession } from './client';
import { chipKeyAlias, forgetDeviceRecordForUser, saveDeviceRecord } from './device';

export async function finishNewDevice(o: {
  username: string;
  userId: string;
  deviceId: string;
  kind: 'phone' | 'computer';
  session: SweetSession;
}): Promise<void> {
  // This device just got a NEW id: drop any record left from an earlier time
  // it was on this account (an old id made it think it had been removed).
  forgetDeviceRecordForUser(o.userId);
  saveDeviceRecord(o.username, { userId: o.userId, deviceId: o.deviceId, alias: '' });
  if (o.kind === 'phone') {
    try {
      const s = await biometricStatus();
      if (s.strong === 'available') {
        const alias = chipKeyAlias(o.userId);
        const key = await createBiometricKey(alias, { invalidateOnNewBiometric: true });
        const sign = (c: Uint8Array) => biometricSign(alias, c, { title: 'Set up this phone', subtitle: 'Your fingerprint logs you in next time 🍬' });
        await registerPhone(o.session.access_token, key.publicKey, sign, o.deviceId);
        saveDeviceRecord(o.username, { userId: o.userId, deviceId: o.deviceId, alias });
      }
    } catch {
      // Skipped or failed: the phone still works; it just can't approve others yet.
    }
  }
  await supabase.auth.setSession({ access_token: o.session.access_token, refresh_token: o.session.refresh_token });
}
