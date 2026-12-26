import { retryUpgradeBackup } from '../../pre-upgrade-backup'
import { parentPort, workerData } from 'node:worker_threads'
import { writeProfileStateBackup } from './profile-state-backup-job'
import { isPlainRecord } from '../../../../shared/validation/plain-record'
import { installWorkerSendLedger } from '../../../worker-threads/worker-send-ledger'

installWorkerSendLedger('orca-profile-state-backup')

if (!parentPort) {
  throw new Error('Profile state backup must run on a worker thread')
}
const port = parentPort
const request: unknown = workerData
if (
  isPlainRecord(request) &&
  request.kind === 'cleanup-upgrade' &&
  typeof request.root === 'string' &&
  typeof request.latestTime === 'number'
) {
  const { root, latestTime } = request
  let stage = 'load cleanup worker'
  void import('../../upgrade-backup-cleanup.js')
    .then(({ cleanupUpgradeBackup }) =>
      cleanupUpgradeBackup(root, Math.min(latestTime, Date.now()), (name) => {
        stage = name
      })
    )
    .then(
      () => port.postMessage({ ok: true }),
      () => port.postMessage({ ok: false, error: `Upgrade backup retained at ${stage}` })
    )
    .finally(() => port.close())
} else if (
  isPlainRecord(request) &&
  request.kind === 'upgrade' &&
  typeof request.root === 'string' &&
  typeof request.version === 'string'
) {
  void retryUpgradeBackup(request.root, request.version)
    .then(
      () => port.postMessage({ ok: true }),
      (error: unknown) => port.postMessage({ ok: false, error: String(error) })
    )
    .finally(() => port.close())
} else {
  if (
    !isPlainRecord(request) ||
    typeof request.databasePath !== 'string' ||
    typeof request.profileId !== 'string' ||
    typeof request.targetPath !== 'string' ||
    (request.temporaryPath !== undefined && typeof request.temporaryPath !== 'string')
  ) {
    throw new Error('Invalid profile state backup request')
  }

  void writeProfileStateBackup({
    databasePath: request.databasePath,
    profileId: request.profileId,
    targetPath: request.targetPath,
    temporaryPath: request.temporaryPath
  })
    .then(
      () => port.postMessage({ ok: true }),
      (error: unknown) => port.postMessage({ ok: false, error: String(error) })
    )
    .finally(() => port.close())
}
