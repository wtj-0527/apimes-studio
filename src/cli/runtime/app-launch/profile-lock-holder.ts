import { join } from 'node:path'
import {
  APIMES_DAEMON_LOCK_FILE_NAME,
  compareOrcadProcessIdentity,
  readOrcadInstanceLockRecord
} from '../../../main/apimes-studiod/instance-lock/profile-lock-record'

/** Only a proven holder counts: a crash leaves a record whose PID another program may reuse. */
export function readProvenProfileLockHolder(userDataPath: string): number | null {
  const record = readOrcadInstanceLockRecord(join(userDataPath, APIMES_DAEMON_LOCK_FILE_NAME))
  return record && compareOrcadProcessIdentity(record.pid, record) === 'matches' ? record.pid : null
}
