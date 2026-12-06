// Mes fork layer (docs/mes/FORK.md): which machine signs in to APIMes, so signing in again on the
// same machine (typically after a reinstall, which loses the old key without signing it out)
// replaces its device on APIMes 「我的设备」 instead of adding another card. The OS machine id
// (/etc/machine-id, Windows MachineGuid, macOS IOPlatformUUID, read as upstream does for profile
// locks) survives reinstalls; only a salted SHA-256 of it leaves the machine.
import { createHash } from 'node:crypto'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'

const SALT = 'APIMes Studio device sign-in\0'

/** 64 hex chars for this machine; null when the OS gives no usable machine id. */
export function apimesMachineId(
  readMachineId: () => string | null = profileStateAccessMachineIdentity
): string | null {
  const id = readMachineId()
  return id
    ? createHash('sha256')
        .update(SALT + id)
        .digest('hex')
    : null
}
