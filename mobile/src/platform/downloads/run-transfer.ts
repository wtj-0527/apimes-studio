import { AppState, Platform } from 'react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { loadHostCatalog } from '../../host-catalog/host-store'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { pairedPeerFingerprint } from '../../transport/encryption/paired-peer-fingerprint'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { createDownloadScreenLock } from '../file-sharing/download-screen-lock'
import { saveAndroidAttachment } from '../file-sharing/save-android-attachment'
import { shareDownload } from '../../../modules/apimes-mobile-web-shell/src/index'
import { transfer } from './download-file'
import { androidJobs, hasLease } from './android-jobs'
import type { Task } from './download-results'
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
  publish: () => void,
  cancel: (task: Task) => void,
  complete: (saved: Awaited<ReturnType<typeof saveAndroidAttachment>> | undefined) => void,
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
      complete(undefined)
    }
  }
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
      if (background) {
        offlineSince ||= Date.now()
        if (
          !host?.profile ||
          client?.getState() === 'auth-failed' ||
          Date.now() - offlineSince > 45000
        ) {
          return
        }
      }
      task.waiting = true
      publish()
      await delay(1500, signal)
      continue
    }
    offlineSince = 0
    task.waiting = false
    publish()
    const generation = client.getGeneration?.()
    const release = background ? () => {} : hold(signal)
    let file
    try {
      file = await transfer(
        task,
        client,
        signal,
        (bytes, total) => {
          const last = task.progress
          task.progress = { bytes, total }
          if (
            !last ||
            Math.floor((last.bytes * 100) / total) !== Math.floor((bytes * 100) / total)
          ) {
            if (hasLease(task.id)) {
              const live = androidJobs?.progress(
                task.id,
                total ? Math.floor((bytes * 100) / total) : 0
              )
              if (background && !live) {
                throw new Error('Job stopped')
              }
            }
            publish()
          }
        },
        () => {
          task.changed = true
          publish()
        }
      )
    } catch (error) {
      signal.throwIfAborted()
      if (
        error instanceof BridgeNativeVerbRefusedError ||
        /ENOSPC|disk write|no space/i.test(String(error))
      ) {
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
      publish()
      await delay(2000 * Math.max(1, retry), signal)
      continue
    } finally {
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
    complete(saved)
    return
  }
}
