import { join } from 'node:path'
import { APIMES_DAEMON_LOCK_FILE_NAME } from '../../../main/orcad/instance-lock/orcad-instance-lock'
import { readOrcadInstanceLockRecord } from '../../../main/orcad/instance-lock/orcad-instance-lock-record'
import { compareOrcadProcessIdentity } from '../../../main/orcad/instance-lock/orcad-process-start-time'

/** Only a proven holder counts: a crash leaves a record whose PID another program may reuse. */
export function readProvenProfileLockHolder(userDataPath: string): number | null {
  const record = readOrcadInstanceLockRecord(join(userDataPath, APIMES_DAEMON_LOCK_FILE_NAME))
  return record && compareOrcadProcessIdentity(record.pid, record) === 'matches' ? record.pid : null
}
