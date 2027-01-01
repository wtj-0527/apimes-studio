import { createHash } from 'node:crypto'
import { access, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateStatus } from '#shared/updater/update-status-types'

let marker: string | undefined
let active = false
let persisted = false
let initial = false

export async function loadStableChannel(userData: string, installId: string): Promise<void> {
  const key = createHash('sha256').update(installId).digest('hex')
  marker = join(userData, `stable-channel-${key}`)
  active = await access(marker).then(
    () => true,
    () => false
  )
  initial = active
  persisted = active
}

export function stableChannelChangedSinceLaunch(): boolean {
  return initial !== active
}

export function followsStableChannel(): boolean {
  return active
}

export async function setStableChannel(enabled: boolean, onChange?: () => void): Promise<void> {
  if (!marker) {
    return
  }
  const changed = active !== enabled
  active = enabled
  if (changed) {
    onChange?.()
  }
  if (persisted !== enabled) {
    try {
      await (enabled ? writeFile(marker, '') : rm(marker, { force: true }))
      persisted = enabled
    } catch {
      console.warn('[updater] Could not save update channel. Will retry on the next heartbeat.')
    }
  }
}

export function allowsApimesVersion(version: string): boolean {
  return !active || /^\d+\.\d+\.\d+$/.test(version)
}

export function withStableChannel(status: UpdateStatus): UpdateStatus {
  return active ? { ...status, stableOnly: true } : status
}
