import { createListenerSet } from '../../../src/shared/collections/listener-set'
import {
  readPageDeviceStore,
  type PageDeviceStore
} from '../mobile-web-shell/bridge/page-storage/page-device-store'
import {
  DEVICE_STORE_MAX_VALUE_LENGTH,
  decodeDeviceStoreValue,
  encodeDeviceStoreValue
} from '../device-store/device-store-value-codec'

// Typed text outlives the page: each owner keeps one row, saved after typing settles and at once when emptied.
const SAVE_DEBOUNCE_MS = 250

/** Where a row lives. A failed read leaves the row unloaded; a write answers whether it stuck. */
export type DurableDraftRowBackend = {
  // Only stores that apply writes in call order can start another before the first reply.
  startEarlyWrite?: PageDeviceStore['startEarlyWrite']
  /** `isUnread`: something is there that doesn't open, so the place is not empty. */
  read: () => Promise<
    | { readonly ok: true; readonly value: unknown; readonly isUnread?: boolean }
    | { readonly ok: false }
  >
  write: (value: unknown, signal?: AbortSignal) => Promise<boolean>
}

export type DurableDraftRowOwner = {
  // Picked at the first load: the device store when the shell grants it, else the owner's fallback.
  backend: () => DurableDraftRowBackend
  // What the row should hold now; null removes it.
  snapshot: () => unknown
  needsWrite?: () => boolean
  saved?: (unchanged?: boolean) => void
  readFailed?: () => void
  // Hands back what the row held; the owner puts it back only where the input is still untouched.
  restore: (saved: unknown) => void
}

export type DurableDraftRow = {
  readonly key: string
  readonly state: () => 'pending' | 'loaded'
  /** Reads the row once per page; later calls wait for every earlier read and write. */
  load: (mode?: 'retry') => Promise<void>
  save: (timing: 'immediate' | 'deferred', edited?: boolean) => void
  tryEarlySave: () => void
  /** Re-read a shared row on reopen only when no local edit is outstanding. */
  refreshIfIdle: () => boolean
  persisted: (value: unknown, allowMemoryOnly?: boolean) => boolean
}

type Row = {
  owner: DurableDraftRowOwner
  backend: DurableDraftRowBackend | null
  // Every read and write of the row runs in order, the load first.
  chain: Promise<void>
  state: 'pending' | 'loaded'
  // After a failed read, no hook or save reads again until then; the text stays in memory meanwhile.
  retryReadAt: number
  // Concurrent writes of the same snapshot need just one acknowledgment.
  latestSnapshot: string | undefined
  // The last write didn't land, so the store may still hold what it was replacing.
  writeFailed: boolean
  writeVersion: number
  editedSinceWrite: boolean
  timer: ReturnType<typeof setTimeout> | null
  // Saves again what didn't land, until an edit's own save takes over.
  retryTimer: ReturnType<typeof setTimeout> | null
  retries: number
  // Reads and writes that failed since the last write that landed.
  failures: number
  // Ends the wait before a row that didn't open is read again.
  stopWaiting: (() => void) | null
  // A write is queued and not started; it snapshots when it runs, so a second would add nothing.
  writeQueued: boolean
  hidingQueued: boolean
  // Reads and writes queued or running; a row with any is released only once they settle.
  steps: number
  // The one read queued or running, which every load joins.
  loading: Promise<void> | null
  // Its computer was removed, so nothing of it is read, written or tried again.
  dropped: boolean
  // Set when the row's owner closed it; runs when the row is dropped.
  onReleased: (() => void) | null
  handle: DurableDraftRow
}

const rows = new Map<string, Row>()

// One retry per row at most this often, however many hooks open it or saves land.
export const DRAFT_READ_RETRY_MS = 10_000
const WRITE_RETRY_MS = [2_000, 5_000, 10_000, 30_000] as const
/** The waits before something that didn't open is taken for damaged. */
export const UNREAD_RETRY_MS = [1_000, 3_000] as const
// One that fails and lands at the next try needs no telling.
const FAILURES_TOLD = 2

const failureListeners = createListenerSet()
export const subscribeDraftFailures = failureListeners.subscribe
/** True while a row's saves keep failing, so its text is only in memory. */
export const isDraftUnsaved = (key: string): boolean =>
  (rows.get(key)?.failures ?? 0) >= FAILURES_TOLD

function setFailures(row: Row, failures: number): void {
  if (row.failures !== failures) {
    row.failures = failures
    failureListeners.notify()
  }
}

// At most 3 UTF-8 bytes per code unit, gzip barely grows any input, base64 adds a third.
const fitsUnencoded = (json: string) => json.length * 4 + 1024 <= DEVICE_STORE_MAX_VALUE_LENGTH

/** A value past the store's cap is refused and would leave an older value behind, so owners keep none instead. */
export function fitsDeviceStore(value: unknown): boolean {
  if (fitsUnencoded(JSON.stringify(value))) {
    return true
  }
  return encodeDeviceStoreValue(value).length <= DEVICE_STORE_MAX_VALUE_LENGTH
}

// The store refuses keys past 512 characters; a long worktree path or id is hashed instead.
const MAX_KEY_LENGTH = 512

function fnv1a(text: string, seed: number): string {
  let hash = seed
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** A 64-bit fingerprint of `text`, for keys and for telling whether text a draft was typed against changed. */
export function draftTextHash(text: string): string {
  return `${fnv1a(text, 0x811c9dc5)}${fnv1a(text, 0x01000193)}`
}

/** `draft:<namespace>:<worktree or ''>:<id>`; the shell binds the host. */
export function durableDraftRowKey(namespace: string, worktreeId: string, id: string): string {
  const key = `draft:${namespace}:${worktreeId}:${id}`
  if (key.length <= MAX_KEY_LENGTH) {
    return key
  }
  const rest = `${worktreeId}:${id}`
  return `draft:${namespace}:#${draftTextHash(rest)}`
}

/** The host and remote runtime a worktree lives on, so two hosts' same-named worktrees never share a draft. */
export type WorkspaceDraftScope = { hostId: string; executionHost?: string; worktreeId: string }

export function workspaceDraftRowKey(
  namespace: string,
  scope: WorkspaceDraftScope,
  id: string
): string {
  return durableDraftRowKey(
    namespace,
    scope.worktreeId,
    `${scope.hostId}:${scope.executionHost ?? ''}:${id}`
  )
}

/** Where a value that doesn't decode is kept once its own row is written again. */
export const UNDECODED_DRAFTS = 'draft:undecoded:'

type DeviceStoreDraftOptions = { shrinkOverCap?: (value: unknown) => unknown }

/** `shrinkOverCap`: what to store instead of a value past the store's cap (null clears), for owners that don't pre-fit. */
export function deviceStoreDraftBackend(
  store: PageDeviceStore,
  key: string,
  options: DeviceStoreDraftOptions = {}
): DurableDraftRowBackend {
  let undecoded: string | null = null
  return {
    read: async () => {
      const read = await store.read('draft', [key])
      if (read.status !== 'ok') {
        return { ok: false }
      }
      const raw = read.values[0] ?? null
      if (read.unread?.includes(key)) {
        return { ok: true, value: null, isUnread: true }
      }
      const value = raw === null ? null : decodeDeviceStoreValue(raw)
      undecoded = value === undefined ? raw : null
      return { ok: true, value: value ?? null }
    },
    write: async (value, signal) => {
      let shrunk = value
      let encoded = shrunk === null ? null : encodeDeviceStoreValue(shrunk)
      // A value past the cap is refused and would leave an older one behind, so it is shrunk or cleared instead.
      while (options.shrinkOverCap && (encoded?.length ?? 0) > DEVICE_STORE_MAX_VALUE_LENGTH) {
        shrunk = options.shrinkOverCap(shrunk)
        encoded = shrunk === null ? null : encodeDeviceStoreValue(shrunk)
      }
      const kept = undecoded
        ? [{ key: `${UNDECODED_DRAFTS}${draftTextHash(key + undecoded)}`, value: undecoded }]
        : []
      const { written } = await store.write('draft', [...kept, { key, value: encoded }], signal)
      if (written) {
        undecoded = null
      }
      return written
    }
  }
}

// An older shell grants no store; there the row lives only as long as the page.
const MEMORY_BACKEND: DurableDraftRowBackend = {
  read: async () => ({ ok: true, value: null }),
  write: async () => true
}

/** The device store when the shell grants it, else memory only, as before the store existed. */
export function pageDraftRowBackend(
  key: string,
  options: DeviceStoreDraftOptions = {}
): DurableDraftRowBackend {
  const store = readPageDeviceStore()
  return store?.available() ? deviceStoreDraftBackend(store, key, options) : MEMORY_BACKEND
}

function enqueue(row: Row, step: () => Promise<void>): Promise<void> {
  row.steps += 1
  row.chain = row.chain
    .then(step)
    .catch((error: unknown) => {
      console.warn('[draft-rows] a draft could not be saved; it is kept in memory', error)
    })
    .finally(() => {
      row.steps -= 1
      releaseIfIdle(row)
    })
  return row.chain
}

function releaseIfIdle(row: Row): void {
  // A write that didn't land keeps the row, so a cleared draft can't come back from the store.
  if (
    row.onReleased &&
    row.steps === 0 &&
    row.timer === null &&
    row.retryTimer === null &&
    !row.writeFailed &&
    rows.get(row.handle.key) === row
  ) {
    const onReleased = row.onReleased
    row.onReleased = null
    rows.delete(row.handle.key)
    onReleased()
  }
}

async function load(row: Row, now?: 'retry' | 'hiding'): Promise<void> {
  if (row.dropped || row.state !== 'pending' || (!now && Date.now() < row.retryReadAt)) {
    return
  }
  row.backend ??= row.owner.backend()
  let read = await row.backend.read()
  for (const wait of now === 'hiding' ? [] : UNREAD_RETRY_MS) {
    if (!read.ok || !read.isUnread) {
      break
    }
    // Hiding ends the wait; a write over what never opened keeps that beside it.
    const isCut = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), wait)
      row.stopWaiting = () => {
        clearTimeout(timer)
        resolve(true)
      }
    })
    row.stopWaiting = null
    read = await row.backend.read()
    if (isCut) {
      break
    }
  }
  if (!read.ok) {
    // A dropped or refused read is retried later, backend re-picked; until then the text stays in memory.
    row.retryReadAt = Date.now() + DRAFT_READ_RETRY_MS
    row.backend = null
    setFailures(row, row.failures + 1)
    row.owner.readFailed?.()
    return
  }
  if (row.failures > 0 && !row.writeFailed) {
    setFailures(row, 0)
  }
  row.state = 'loaded'
  row.latestSnapshot = JSON.stringify(read.value ?? null)
  if (read.value !== null && read.value !== undefined) {
    row.owner.restore(read.value)
  }
}

function stopRetry(row: Row): void {
  if (row.retryTimer !== null) {
    clearTimeout(row.retryTimer)
    row.retryTimer = null
  }
}

async function write(row: Row, claim?: () => AbortSignal): Promise<void> {
  if (row.dropped) {
    return
  }
  if (row.state !== 'loaded' || !row.backend) {
    // Still unread: save again once a read may be retried, so the text doesn't stay only in memory.
    row.timer ??= setTimeout(() => flush(row), Math.max(0, row.retryReadAt - Date.now()))
    if (row.retryReadAt > 0) {
      row.owner.readFailed?.()
    }
    return
  }
  const value = row.owner.snapshot() ?? null
  const serialized = JSON.stringify(value)
  // Leave expensive retries of oversized drafts to the regular save.
  if (claim && !fitsUnencoded(serialized)) {
    return
  }
  row.editedSinceWrite = false
  const changed = serialized !== row.latestSnapshot || row.owner.needsWrite?.() === true
  if (!changed && !row.writeFailed) {
    row.owner.saved?.(true)
    return
  }
  row.latestSnapshot = serialized
  row.writeFailed = true
  const version = changed ? ++row.writeVersion : row.writeVersion
  const isWritten = await row.backend.write(value, claim?.()).catch((error: unknown) => {
    console.warn('[draft-rows] a draft could not be saved; it is kept in memory', error)
    return false
  })
  // A newer write answers for the row, and one that landed since for this one.
  if (row.dropped || row.writeVersion !== version || (!isWritten && !row.writeFailed)) {
    return
  }
  if (!isWritten) {
    setFailures(row, row.failures + 1)
    if (row.timer === null && row.retryTimer === null) {
      const wait = WRITE_RETRY_MS[Math.min(row.retries, WRITE_RETRY_MS.length - 1)]
      row.retries += 1
      row.retryTimer = setTimeout(() => flush(row), wait)
    }
    return
  }
  row.writeFailed = false
  row.retries = 0
  stopRetry(row)
  setFailures(row, 0)
  if (!row.editedSinceWrite) {
    row.owner.saved?.()
  }
}

function flush(row: Row, hiding = false): void {
  if (row.timer !== null) {
    clearTimeout(row.timer)
    row.timer = null
  }
  stopRetry(row)
  row.hidingQueued ||= hiding
  // Why: a stalled store write would otherwise collect one queued write per typing pause.
  if (row.writeQueued) {
    return
  }
  row.writeQueued = true
  void enqueue(row, async () => {
    const queuedHiding = row.hidingQueued
    row.writeQueued = false
    row.hidingQueued = false
    await load(row, queuedHiding ? 'hiding' : undefined)
    await write(row)
  })
}

// The app going to the background may be the last chance before it is killed, so pending or failed saves run then.
function flushPendingOnHide(): void {
  if (document.visibilityState !== 'hidden') {
    return
  }
  for (const [key, row] of rows) {
    row.stopWaiting?.()
    flushPendingDraftRow(key)
  }
}

export function flushPendingDraftRow(key: string): void {
  const row = rows.get(key)
  if (row && (row.timer !== null || row.writeFailed)) {
    // Possibly the last chance before a kill, so a read waiting to be retried is tried now.
    flush(row, true)
  }
}

let flushOnHideInstalled = false

/** One row per key for the page's life; the first owner to open a key keeps it. */
export function durableDraftRow(key: string, owner: DurableDraftRowOwner): DurableDraftRow {
  const existing = rows.get(key)
  if (existing) {
    return existing.handle
  }
  if (!flushOnHideInstalled && typeof document !== 'undefined') {
    flushOnHideInstalled = true
    document.addEventListener('visibilitychange', flushPendingOnHide)
  }
  const row: Row = {
    owner,
    backend: null,
    chain: Promise.resolve(),
    state: 'pending',
    retryReadAt: 0,
    latestSnapshot: undefined,
    writeFailed: false,
    writeVersion: 0,
    editedSinceWrite: false,
    timer: null,
    retryTimer: null,
    retries: 0,
    failures: 0,
    stopWaiting: null,
    writeQueued: false,
    hidingQueued: false,
    steps: 0,
    loading: null,
    dropped: false,
    onReleased: null,
    handle: {
      key,
      state: () => row.state,
      // Why join: an editor asks again on every keystroke while a read is stalled. A joining call
      // waits for the queue's tail, so it still settles after writes queued since that read.
      load: (mode) => {
        if (row.loading) {
          return row.chain
        }
        row.loading = enqueue(row, () => load(row, mode)).finally(() => {
          row.loading = null
        })
        return row.loading
      },
      persisted: (value, allowMemoryOnly = false) =>
        row.state === 'loaded' &&
        (row.backend !== MEMORY_BACKEND || value === null || allowMemoryOnly) &&
        !row.writeFailed &&
        row.latestSnapshot === JSON.stringify(value),
      refreshIfIdle: () => {
        if (
          row.state !== 'loaded' ||
          row.loading ||
          row.steps ||
          row.timer !== null ||
          row.writeFailed ||
          row.backend === MEMORY_BACKEND
        ) {
          return false
        }
        row.state = 'pending'
        row.backend = null
        row.retryReadAt = 0
        return true
      },
      tryEarlySave: () => {
        // An oversized draft can still block a reload without needing another snapshot.
        if (!row.steps && (row.timer !== null || row.writeFailed)) {
          // A lost early reply must not block the scheduled save or next edit.
          row.backend?.startEarlyWrite?.(key, (claim) => write(row, claim))
        }
      },
      save: (timing, edited) => {
        // A late reply still records what landed, but cannot clear a newer edit.
        row.editedSinceWrite ||= edited === true
        stopRetry(row)
        row.retries = 0
        if (timing === 'immediate') {
          flush(row)
          return
        }
        row.timer ??= setTimeout(() => flush(row), SAVE_DEBOUNCE_MS)
      }
    }
  }
  rows.set(key, row)
  return row.handle
}

/**
 * Forgets a closed row once nothing is pending, so documents the page has left don't pile up.
 * `onReleased` runs when it goes; opening the key again first keeps it.
 */
export function releaseDurableDraftRow(key: string, onReleased: () => void): void {
  const row = rows.get(key)
  if (!row) {
    onReleased()
    return
  }
  row.onReleased = onReleased
  releaseIfIdle(row)
}

/** Cancels a pending release: the row's owner opened the key again. */
export function keepDurableDraftRow(key: string): void {
  const row = rows.get(key)
  if (row) {
    row.onReleased = null
  }
}

/** Forgets a row whatever is still unsaved in it: its computer was removed, and its drafts with it. */
export function dropDurableDraftRow(key: string): void {
  const row = rows.get(key)
  if (!row) {
    return
  }
  rows.delete(key)
  row.dropped = true
  stopRetry(row)
  if (row.timer !== null) {
    clearTimeout(row.timer)
    row.timer = null
  }
  row.stopWaiting?.()
  failureListeners.notify()
}

export function resetDurableDraftRowsForTests(): void {
  for (const row of rows.values()) {
    if (row.timer !== null) {
      clearTimeout(row.timer)
    }
    stopRetry(row)
  }
  rows.clear()
}
