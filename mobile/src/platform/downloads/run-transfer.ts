import { traceTransfer } from '../../diagnostics/transfer-failures'
import { AppState, Platform } from 'react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { pairedPeerFingerprint } from '../../transport/encryption/paired-peer-fingerprint'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { createDownloadScreenLock } from '../file-sharing/download-screen-lock'
import { saveAndroidAttachment } from '../file-sharing/save-android-attachment'
import { shareDownload } from '../../../modules/apimes-mobile-web-shell/src/index'
import { createTransferMeter } from '../../../../src/shared/transfer-progress/transfer-meter'
import {
  transferParts,
  transferPercent
} from '../../../../src/shared/transfer-progress/transfer-words'
import { translate } from '../../i18n/mobile-i18n'
import { transfer } from './download-file'
import { androidJobs, hasLease } from './android-jobs'
import type { Task } from './download-results'
const NOTIFY_INTERVAL_MS = 1000
const hold = createDownloadScreenLock({
  activate: activateKeepAwakeAsync,
  deactivate: deactivateKeepAwake
})
function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}
export async function runTransfer(
  task: Task,
  signal: AbortSignal,
  read: () => RpcClient | null,
  background: boolean,
  cancel: (task: Task) => void,
  complete: (saved: Awaited<ReturnType<typeof saveAndroidAttachment>> | undefined) => Promise<void>,
  local?: { uri: string }
) {
  async function present(uri: string) {
    let saved = false
    try {
      saved = await shareDownload(uri)
    } finally {
      task.paused = !saved
    }
    if (saved) {
      await complete(undefined)
    }
  }
  const trace = traceTransfer('download')
  const meter = createTransferMeter()
  let notifiedAt = 0
  const notify = (): boolean | undefined => {
    notifiedAt = Date.now()
    const { bytes, total } = task.progress ?? { bytes: 0, total: 0 }
    const { done, detail } = transferParts({ bytes, total }, meter.read(), translate)
    return androidJobs?.progress(
      task.id,
      total > 0 ? transferPercent(bytes, total) : -1,
      [done, detail].filter(Boolean).join(' · ')
    )
  }
  let highWater = task.progress?.bytes ?? 0
  let retry = 0
  let offlineSince = 0
  while (!signal.aborted) {
    if (background && !hasLease(task.id)) {
      return
    }
    const hosts = await loadHostCatalog().catch(() => null)
    signal.throwIfAborted()
    const host = hosts?.find((h) => h.id === task.hostId)
    if (hosts && (!host || pairedPeerFingerprint(host.publicKeyB64) !== task.peer)) {
      cancel(task)
      return
    }
    if (local && host) {
      return present(local.uri)
    }
    const client = read()
    if (!host?.profile || client?.getState() !== 'connected') {
      if (!task.waiting) {
        trace.stage('waiting', client?.getActivePath?.())
      }
      if (background) {
        offlineSince ||= Date.now()
        if (
          !host?.profile ||
          client?.getState() === 'auth-failed' ||
          Date.now() - offlineSince > 45000
        ) {
          trace.fail('offline')
          return
        }
      }
      task.waiting = true
      await delay(1500, signal)
      continue
    }
    offlineSince = 0
    task.waiting = false
    const generation = client.getGeneration?.()
    const release = background ? () => {} : hold(signal)
    // A stalled transfer makes no progress, so the notification has its own clock.
    const notifying = setInterval(() => {
      if (task.progress && Date.now() - notifiedAt >= NOTIFY_INTERVAL_MS && hasLease(task.id)) {
        notify()
      }
    }, NOTIFY_INTERVAL_MS)
    let file
    try {
      trace.stage(highWater ? 'resume' : 'read', client.getActivePath?.())
      let receiving = false
      file = await transfer(
        task,
        client,
        signal,
        (bytes, total) => {
          if (bytes > highWater) {
            if (!receiving) {
              trace.stage('write', client.getActivePath?.())
            }
            receiving = true
            highWater = bytes
            retry = 0
          }
          task.progress = { bytes, total }
          meter.add(bytes, total)
          if (Date.now() - notifiedAt >= NOTIFY_INTERVAL_MS && hasLease(task.id)) {
            const live = notify()
            if (background && !live) {
              throw new Error('Job stopped')
            }
          }
        },
        () => {
          highWater = 0
          task.changed = true
        }
      )
      // Saving the file can take a while, and the last count was likely held back.
      if (hasLease(task.id)) {
        notify()
      }
    } catch (error) {
      signal.throwIfAborted()
      const storage = /ENOSPC|disk write|no space/i.test(String(error))
      trace.fail(
        storage
          ? 'storage'
          : error instanceof BridgeNativeVerbRefusedError
            ? 'refused'
            : client.getState() !== 'connected'
              ? 'offline'
              : /timed? ?out/i.test(String(error))
                ? 'timeout'
                : 'interrupted'
      )
      if (error instanceof BridgeNativeVerbRefusedError || storage) {
        throw error
      }
      if (
        client.getState() === 'connected' &&
        generation === client.getGeneration?.() &&
        ++retry > 2
      ) {
        throw error
      }
      task.waiting = true
      await delay(2000 * Math.max(1, retry), signal)
      continue
    } finally {
      clearInterval(notifying)
      release()
    }
    signal.throwIfAborted()
    if (background ? !hasLease(task.id) : AppState.currentState !== 'active') {
      return
    }
    if (background && Platform.OS === 'android' && Number(Platform.Version) < 29) {
      return
    }
    const saved = Platform.OS === 'android' ? await saveAndroidAttachment(file, true) : undefined
    if (Platform.OS === 'ios') {
      return present(file.uri)
    }
    await complete(saved)
    return
  }
}
