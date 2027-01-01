import type { DeviceStore } from '../../device-store/device-store-contract'
import { DEVICE_STORE_MAX_VALUE_LENGTH } from '../../device-store/device-store-value-codec'
import {
  BRIDGE_STORE_READ_REPLY_BUDGET_CHARS,
  storeParamsSchema,
  type BridgeStoreReadResult,
  type BridgeStoreWriteResult
} from '../bridge/native-capabilities/bridge-store-verb'

// An older page takes a draft that doesn't open for none, and may then drop its list of drafts. So it is
// told to ask again, until one it keeps asking for has stayed shut this long: what it holds of its own
// would never be saved otherwise, and a write keeps the shut one aside.
const TOLD_TO_RETRY_MS = 30_000
// Asked for again only after this is another visit, not the same wait.
const SAME_WAIT_MS = 60_000
const waits = new WeakMap<DeviceStore, Map<string, { since: number; asked: number }>>()

function mustAskAgain(store: DeviceStore, id: string, isUnread: boolean): boolean {
  const waiting = waits.get(store) ?? new Map<string, { since: number; asked: number }>()
  waits.set(store, waiting)
  if (!isUnread) {
    waiting.delete(id)
    return false
  }
  const now = Date.now()
  const before = waiting.get(id)
  const since = before && now - before.asked < SAME_WAIT_MS ? before.since : now
  waiting.set(id, { since, asked: now })
  return now - since < TOLD_TO_RETRY_MS
}

// The host comes from the shell screen, never from params: it is the only fence between hosts' values.
export async function serveDeviceStoreVerb(
  store: DeviceStore,
  hostId: string,
  params: unknown
): Promise<BridgeStoreReadResult | BridgeStoreWriteResult> {
  const call = storeParamsSchema.parse(params)
  if (call.action === 'write') {
    return store.write(hostId, call.table, call.ops)
  }
  // Reads only as many keys as are sure to fit the reply budget, so no value is decrypted and then dropped;
  // the rest go back as deferred for the page to read again. Values are base64, so characters are reply bytes.
  const values: (string | null)[] = []
  const unread: number[] = []
  let filled = 0
  while (values.length < call.keys.length) {
    const room = Math.floor(
      (BRIDGE_STORE_READ_REPLY_BUDGET_CHARS - filled) / DEVICE_STORE_MAX_VALUE_LENGTH
    )
    if (room === 0) {
      break
    }
    const read = await store.read(
      hostId,
      call.table,
      call.keys.slice(values.length, values.length + room)
    )
    if (read.status === 'unavailable') {
      return { refusal: 'unavailable' }
    }
    if (!call.unread && call.table === 'draft') {
      const asked = call.keys.slice(values.length, values.length + room)
      const again = asked.filter((key) =>
        mustAskAgain(store, `${hostId}\0${key}`, read.unread?.includes(key) === true)
      )
      if (again.length > 0) {
        return { refusal: 'unavailable' }
      }
    }
    for (const value of read.values) {
      if (read.unread?.includes(call.keys[values.length]!)) {
        unread.push(values.length)
      }
      filled += value?.length ?? 0
      values.push(value)
    }
  }
  const deferred = call.keys.slice(values.length).map((_key, at) => values.length + at)
  return {
    values: [...values, ...deferred.map(() => null)],
    deferred,
    ...(call.unread ? { unread } : {})
  }
}
