import { join } from 'node:path'
import type { PushUnregisterOutbox } from './push-unregister-outbox'
import type { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import type { OrcaRuntimeRpcServer } from '../rpc/server/runtime-rpc'
import type { MobilePushDeliveryMode } from './mobile-push-delivery-policy'
import { createHmac, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile, rm } from 'node:fs/promises'
import nacl from 'tweetnacl'

import type { PushSendNotification } from './push-gateway-client'

type Row = {
  device: string
  scope: string
  receipt: string
  notification: PushSendNotification
  expires: number
}
type Frame = { type: 'androidDelivery'; receipt: string; notification: PushSendNotification }
type Listener = (frame: Frame) => void
export const androidDeliveries = new WeakMap<object, AndroidDelivery>()

export class AndroidDelivery {
  private rows: Row[] = []
  private listeners = new Map<string, Set<Listener>>()
  private key: Buffer
  private results = new Map<
    string,
    { device: string; state: 'received' | 'presented' | 'suppressed' }
  >()
  constructor(
    private file: string,
    secret: Uint8Array,
    private scope: (device: string) => string | undefined
  ) {
    this.key = createHmac('sha256', secret).update('apimes-android-delivery-v1').digest()
    this.pending = this.restore()
  }
  private pending: Promise<void>
  flush() {
    return this.pending
  }
  private async restore() {
    try {
      const bytes = await readFile(this.file)
      const data = nacl.secretbox.open(bytes.subarray(24), bytes.subarray(0, 24), this.key)
      if (!data) {
        return
      }
      const restored: Row[] = JSON.parse(Buffer.from(data).toString())
      const live = restored.filter(
        (r) =>
          r.expires > Date.now() &&
          this.scope(r.device) === r.scope &&
          !this.rows.some(
            (row) =>
              row.device === r.device &&
              row.notification.notificationEpoch === r.notification.notificationEpoch &&
              row.notification.notificationId === r.notification.notificationId &&
              row.notification.notificationSeq >= r.notification.notificationSeq
          )
      )
      this.rows = [...live, ...this.rows].slice(-512)
      for (const row of live) {
        for (const listener of this.listeners.get(row.device) ?? []) {
          this.emit(listener, row)
        }
      }
      if (live.length !== restored.length) {
        this.save()
      }
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        console.warn('[push] Unable to restore Android deliveries')
      }
    }
  }
  private save() {
    this.pending = this.pending
      .then(async () => {
        const nonce = nacl.randomBytes(24)
        const encrypted = nacl.secretbox(Buffer.from(JSON.stringify(this.rows)), nonce, this.key)
        const tmp = `${this.file}.${randomUUID()}`
        try {
          await writeFile(tmp, Buffer.concat([nonce, encrypted]), { mode: 0o600, flag: 'wx' })
          await rename(tmp, this.file)
        } finally {
          await rm(tmp, { force: true })
        }
      })
      .catch(() => console.warn('[push] Unable to persist Android deliveries'))
  }
  prune() {
    const next = this.rows.filter((r) => r.expires > Date.now() && this.scope(r.device) === r.scope)
    if (next.length !== this.rows.length) {
      this.rows = next
      this.save()
    }
  }
  subscribe(device: string, listener: Listener) {
    this.prune()
    const set = this.listeners.get(device) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(device, set)
    for (const row of this.rows) {
      if (row.device === device) {
        this.emit(listener, row)
      }
    }
    return () => {
      set.delete(listener)
      if (!set.size) {
        this.listeners.delete(device)
      }
    }
  }
  private emit(listener: Listener, row: Row) {
    try {
      listener({ type: 'androidDelivery', receipt: row.receipt, notification: row.notification })
    } catch {
      /* Replay after reconnect. */
    }
  }
  enqueue(device: string, notification: PushSendNotification) {
    const scope = this.scope(device)
    if (!scope) {
      return
    }
    this.prune()
    const row = {
      device,
      scope,
      receipt: randomUUID(),
      notification,
      expires: notification.expiresAt ?? Date.now() + 300000
    }
    if (notification.kind === 'dismiss') {
      this.rows = this.rows.filter(
        (r) =>
          r.device !== device ||
          r.notification.notificationEpoch !== notification.notificationEpoch ||
          r.notification.notificationId !== notification.notificationId ||
          r.notification.notificationSeq > notification.notificationSeq
      )
    }
    const own = this.rows.filter((r) => r.device === device)
    if (own.length >= 64) {
      this.rows = this.rows.filter((r) => r !== own[0])
    }
    this.rows.push(row)
    this.rows = this.rows.slice(-512)
    this.save()
    for (const listener of this.listeners.get(device) ?? []) {
      this.emit(listener, row)
    }
    return row.receipt
  }
  ack(device: string, receipt: string, state: 'received' | 'presented' | 'suppressed') {
    this.prune()
    const row = this.rows.find((r) => r.device === device && r.receipt === receipt)
    if (!row) {
      return
    }
    this.results.set(receipt, { device, state })
    if (this.results.size > 512) {
      this.results.delete(this.results.keys().next().value!)
    }
    if (state !== 'received') {
      this.rows = this.rows.filter((r) => r !== row)
      this.save()
    }
  }
  async testStatus(device: string, receipt: string) {
    for (let i = 0; i < 15; i++) {
      const state = this.status(device, receipt)
      if (state === 'suppressed' || state === 'presented') {
        return state
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return this.status(device, receipt)
  }
  status(device: string, receipt: string) {
    const result = this.results.get(receipt)
    return result?.device === device ? result.state : undefined
  }
}

export function createDelivery(
  outbox: PushUnregisterOutbox,
  rpc: OrcaRuntimeRpcServer,
  registry: DeviceRegistry,
  mode: MobilePushDeliveryMode
) {
  return new AndroidDelivery(
    join(outbox.userDataPath, 'android-delivery.json'),
    rpc.getE2EEKeypair()!.secretKey,
    (device) => {
      const entry = registry.getDevice(device)
      const r = entry?.pushRegistration
      return mode !== 'disabled' &&
        entry?.scope === 'mobile' &&
        r?.android &&
        r.expiresAt > Date.now()
        ? JSON.stringify([
            mode,
            entry.pairedAt,
            entry.credentialRevision,
            entry.orcaAccount?.id,
            entry.parentDeviceId,
            entry.parentDeviceId ? registry.getDevice(entry.parentDeviceId)?.orcaAccount?.id : null,
            r.tokenDigest ?? r.registrationId,
            r.filter
          ])
        : undefined
    }
  )
}
