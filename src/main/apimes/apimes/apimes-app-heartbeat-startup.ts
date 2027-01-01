// APIMes fork layer: wires the APIMes app heartbeat (apimes-app-heartbeat.ts) to Electron.
import { followsStableChannel, setStableChannel } from '../../updater/apimes-stable-channel'
import { applyStableChannelChange } from '../../updater/updater-service-slot'
import { app, net } from 'electron'
import { apimesBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import { mainProcessState } from '../../startup/main-process-state'
import type { Store } from '../../persistence/loading-store/store'
import { currentApimesKey } from './apimes-cloud-account'
import { currentDeviceOs } from './apimes-device-os'
import { apimesMachineId } from './apimes-machine-id'
import { apimesBuildHash } from './apimes-build-hash'
import { setUpdateRequired } from './apimes-update-required-state'
import {
  heartbeatDisabled,
  startApimesAppHeartbeat,
  type HeartbeatInfo
} from './apimes-app-heartbeat'

const REQUEST_TIMEOUT_MS = 15_000

let osName: Promise<string> | null = null
let machineId: Promise<string | null> | null = null

async function info(): Promise<HeartbeatInfo> {
  osName ??= currentDeviceOs().catch(() => '')
  machineId ??= apimesMachineId().catch(() => null)
  const [os, machine, build] = await Promise.all([osName, machineId, apimesBuildHash()])
  return {
    app_version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    os_version: os,
    ...(machine ? { machine_id: machine } : {}),
    ...(build ? { build_hash: build } : {})
  }
}

async function post(url: string, body: string, headers: Record<string, string>) {
  const response = await net.fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  const text = await response.text()
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  return { status: response.status, body: parsed }
}

async function deviceSignedOut(key: string): Promise<void> {
  const account = mainProcessState.core.orcaAccount
  await account?.deviceSignedOut(key)
  // Asks whether the cloud sign-in ended with it.
  await account?.refreshAuth({ notifyUnchanged: false })
}

/** Starts the heartbeat unless disabled; returns a stop function. */
export function startApimesStoreHeartbeat(store: Store): () => void {
  if (heartbeatDisabled(process.env, app.isPackaged)) {
    return () => {}
  }
  const stop = startApimesAppHeartbeat({
    installId: () => store.getSettings().telemetry?.installId,
    apimesKey: () => currentApimesKey(store),
    baseUrl: () => apimesBaseUrl(),
    info,
    post,
    followsStableChannel,
    onStableChannel: (enabled) => setStableChannel(enabled, applyStableChannelChange),
    onUpdateRequired: setUpdateRequired,
    onDeviceSignedOut: (key) => void deviceSignedOut(key),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms)
      timer.unref?.()
      return () => clearTimeout(timer)
    }
  })
  app.once('will-quit', stop)
  return stop
}
