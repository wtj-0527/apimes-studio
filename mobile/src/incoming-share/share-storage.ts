import { requireOptionalNativeModule } from 'expo-modules-core'
import * as z from 'zod'
import { decodePublishedBatch, targetSchema, type Batch } from './model'
import { loadHostCatalog } from '../host-catalog/host-store'
import { snapshotJSON, type snapshotHosts } from './share-snapshot'
type Storage = {
  pickerVersion?: number
  adopt(id: string, key: string, uri: string, expected: number): Promise<void>
  discard(id: string, key: string): Promise<void>
  list(): Promise<string[]>
  read(id: string): Promise<string | null>
  write(id: string, value: string): Promise<void>
  remove(id: string): Promise<void>
  uri(id: string, key: string): Promise<string>
  chunk(id: string, key: string, offset: number, size: number): Promise<string>
}
export const storage = requireOptionalNativeModule<Storage>('IncomingShare')
let tail = Promise.resolve()
export function serialize<T>(work: (store: Storage) => Promise<T>) {
  const next = tail.then(() => {
    if (!storage) {
      throw new Error('Share storage unavailable')
    }
    return work(storage)
  })
  tail = next.then(
    () => {},
    () => {}
  )
  return next
}
export async function index(store: Storage) {
  const raw = await store.read('index')
  try {
    const values = z.array(z.unknown()).parse(JSON.parse(raw ?? '[]'))
    return values.flatMap((item) => {
      const parsed = targetSchema.safeParse(item)
      if (!parsed.success) {
        console.warn('[share] invalid visit')
        return []
      }
      return [parsed.data]
    })
  } catch {
    console.warn('[share] invalid visit index')
    return []
  }
}
export async function read(store: Storage, id: string) {
  if (!z.uuid().safeParse(id).success) {
    return null
  }
  return decodePublishedBatch(id, await store.read(id))
}
export async function all(store: Storage) {
  const batches: Batch[] = []
  for (const id of await store.list()) {
    const batch = await read(store, id)
    if (batch) {
      batches.push(batch)
    }
  }
  return batches.sort((a, b) => a.created - b.created)
}
export async function saveSnapshot(store: Storage, hosts: ReturnType<typeof snapshotHosts>) {
  if (store.pickerVersion !== 2) {
    return
  }
  const previous = await store.read('picker')
  const json = snapshotJSON(hosts, previous)
  if (json !== previous) {
    await store.write('picker', json)
  }
}
export function publishSnapshot(data: ReturnType<typeof snapshotHosts>) {
  return serialize(async (store) => {
    const paired = await loadHostCatalog()
    await saveSnapshot(
      store,
      paired.map(
        ({ id, name }) => data.find((h) => h.id === id) ?? { id, name, updated: 0, rows: [] }
      )
    )
  })
}
