// Removes everything Sweet ID keeps on THIS device for an account: the master
// key (and the chip/browser key that locked it), the fingerprint key and the
// device record, and the encrypted-chat keys (device signing key, pins).
// Used when this device is removed from the account.
import { deleteBiometricKey } from '../native/biometric';
import { forgetArkOnDevice } from './accountKeys';
import { deviceRecordForUser, forgetDeviceRecordForUser } from './device';
import { forgetSecret } from './secureStore';
import { forgetE2eOnDevice } from '../e2e/keyring';

export async function wipeThisDevice(userId: string): Promise<void> {
  const rec = deviceRecordForUser(userId);
  await forgetArkOnDevice(userId);
  if (rec?.alias) {
    try {
      await deleteBiometricKey(rec.alias);
    } catch {
      /* already gone */
    }
  }
  forgetDeviceRecordForUser(userId);
  forgetE2eOnDevice(userId);
  try {
    await forgetSecret(`dev-${userId}`); // this device's message-signing key
  } catch {
    /* already gone */
  }
}
