import { randomV4Uuid } from '../platform/random-v4-uuid'
import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { requireOptionalNativeModule } from 'expo-modules-core'
import * as z from 'zod'
import {
  decodePublishedBatch,
  retainedBatch,
  sameChat,
  shareVerb,
  targetSchema,
  validateItems,
  type Batch,
  type Target,
  type ShareReply
} from './model'
import { loadHostCatalog } from '../host-catalog/host-store'

type Storage = {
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
function serialize<T>(work: (store: Storage) => Promise<T>) {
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
async function index(store: Storage) {
  return targetSchema.array().parse(JSON.parse((await store.read('index')) ?? '[]'))
}
async function read(store: Storage, id: string) {
  if (!z.uuid().safeParse(id).success) {
    return null
  }
  return decodePublishedBatch(id, await store.read(id))
}
async function all(store: Storage) {
  const batches: Batch[] = []
  for (const id of await store.list()) {
    const batch = await read(store, id)
    if (batch) {
      batches.push(batch)
    }
  }
  return batches.sort((a, b) => a.created - b.created)
}
export function dismissShare(id: string) {
  return serialize(async (store) => {
    const batch = await read(store, id)
    if (batch && !batch.target) {
      await store.remove(id)
    }
  })
}
export function waitForPairing(id: string) {
  return serialize(async (store) => {
    const batch = await read(store, id)
    if (batch && !batch.target) {
      await store.write(id, JSON.stringify({ ...batch, presentation: 'choosing' }))
    }
  })
}
export function removeSharedItem(id: string, index: number) {
  return serialize(async (store) => {
    const batch = await read(store, id)
    if (!batch || batch.target || !batch.items[index]) {
      return
    }
    const [removed] = batch.items.splice(index, 1)
    if (!batch.items.length) {
      return store.remove(id)
    }
    await store.write(id, JSON.stringify(batch))
    if (removed.key) {
      await store.discard(id, removed.key).catch(() => undefined)
    }
  })
}

export function refreshInbox(trigger: 'foreground' | 'cleanup' = 'cleanup') {
  return serialize(async (store) => {
    const hosts = await loadHostCatalog()
    const names = new Map(hosts.map((h) => [h.id, h.name]))
    const targets = (await index(store)).flatMap((t) =>
      names.has(t.hostId) ? [{ ...t, computer: names.get(t.hostId)! }] : []
    )
    await store.write('index', JSON.stringify(targets))
    const batches: Batch[] = []
    for (const b of await all(store)) {
      const next = retainedBatch(b, new Set(names.keys()), Date.now())
      if (!next) {
        await store.remove(b.id)
      } else {
        if (next !== b) {
          await store.write(b.id, JSON.stringify(next))
        }
        if (
          !next.opened &&
          (next.presentation === 'new' ||
            (trigger === 'foreground' &&
              hosts.length &&
              next.presentation === 'choosing' &&
              !next.target))
        ) {
          batches.unshift(next)
        }
      }
    }
    const first =
      trigger === 'cleanup'
        ? undefined
        : (batches.find((b) => b.presentation === 'new') ?? batches[0])
    if (first) {
      first.presentation = 'shown'
      await store.write(first.id, JSON.stringify(first))
    }
    return {
      targets,
      batches: first ? [first] : [],
      hosts: hosts.map(({ id, name }) => ({ id, name }))
    }
  })
}
export function choose(batch: Batch, target: Target) {
  return serialize(async (store) => {
    const existing = await read(store, batch.id)
    if (
      !existing ||
      existing.target ||
      !target.sessionId ||
      !(await loadHostCatalog()).some((h) => h.id === target.hostId)
    ) {
      throw new Error('Share expired')
    }
    const items = batch.items.filter((i) => !i.error)
    await store.write(
      batch.id,
      JSON.stringify({ ...batch, target: targetSchema.parse(target), items })
    )
    for (const item of existing.items) {
      if (item.key && !items.some((i) => i.key === item.key)) {
        await store.discard(batch.id, item.key).catch(() => undefined)
      }
    }
  })
}
export function serveShare(hostId: string, input: unknown): Promise<ShareReply> {
  const request = shareVerb.params.parse(input)
  const dest = { ...request, hostId }
  return serialize(async (store) => {
    if (request.action === 'visit' || request.action === 'closed') {
      const current = await index(store)
      const others = current.filter((t) => !sameChat(t, dest))
      if (request.action === 'closed') {
        await store.write('index', JSON.stringify(others))
        for (const b of await all(store)) {
          if (b.target && sameChat(b.target, dest)) {
            await store.remove(b.id)
          }
        }
        return {}
      }
      const host = (await loadHostCatalog()).find((h) => h.id === hostId)
      if (!host) {
        return {}
      }
      const batches = (await all(store)).filter((b) => b.target && sameChat(b.target, dest))
      const metadata = batches[0]?.target ?? current.find((t) => sameChat(t, dest))
      const target = targetSchema.parse({
        ...metadata,
        ...dest,
        used: Date.now(),
        computer: host.name
      })
      await store.write('index', JSON.stringify([target, ...others].slice(0, 100)))
      return { batches }
    }
    if (request.action === 'pick') {
      const target = (await index(store)).find((t) => sameChat(t, dest))
      if (!target) {
        return {}
      }
      const result = await getDocumentAsync({
        type: '*/*',
        multiple: true,
        copyToCacheDirectory: false
      })
      if (result.canceled) {
        return {}
      }
      const id = randomV4Uuid()
      const items = validateItems(
        result.assets.map((asset) => ({
          key: randomV4Uuid(),
          name: asset.name,
          mime: asset.mimeType ?? 'application/octet-stream',
          size: asset.size ?? (asset.uri.startsWith('file:') ? new File(asset.uri).size : undefined)
        }))
      )
      for (const [i, item] of items.entries()) {
        const uri = result.assets[i].uri
        if (!item.error && item.key) {
          try {
            if (Paths.availableDiskSpace < (item.size ?? 0) + 65536) {
              item.error = 'space'
              continue
            }
            await store.adopt(id, item.key, uri, item.size!)
          } catch {
            item.error = Paths.availableDiskSpace < (item.size ?? 0) + 65536 ? 'space' : 'read'
          }
        }
      }
      for (const item of items) {
        if (item.error) {
          delete item.key
        }
      }
      const batch = { id, items, created: Date.now(), target, opened: true }
      if (items.some((i) => !i.error)) {
        await store.write(id, JSON.stringify(batch))
      }
      return { batches: [batch] }
    }
    const batch = await read(store, request.id)
    if (!batch?.target || !sameChat(batch.target, dest)) {
      throw new Error('Share unavailable')
    }
    if (request.action === 'read') {
      const file = batch.items.find(
        (i) => !i.error && i.key === request.key && i.size !== undefined
      )
      if (!file || request.offset + request.size > file.size!) {
        throw new Error('Share range unavailable')
      }
      return { base64: await store.chunk(batch.id, request.key, request.offset, request.size) }
    }
    if (request.action === 'progress') {
      const item = batch.items.find((i) => i.key === request.key)
      if (item) {
        item.transferred = request.bytes
      }
    } else if (request.action === 'opened') {
      batch.opened = true
    } else if (request.key) {
      batch.items = batch.items.filter((i) => i.key !== request.key)
    } else {
      // A legacy page can finish the text while it still refuses a staged file.
      if (batch.items.some((item) => item.key)) {
        batch.items = batch.items.filter((item) => item.key)
        delete batch.note
        await store.write(batch.id, JSON.stringify(batch))
        return {}
      }
      await store.remove(batch.id)
      return {}
    }
    await store.write(batch.id, JSON.stringify(batch))
    if (request.action === 'remove' && request.key) {
      await store.discard(batch.id, request.key).catch(() => undefined)
    }
    return {}
  })
}
export function updateNote(id: string, note: string) {
  return serialize(async (store) => {
    const batch = await read(store, id)
    if (batch?.target && !batch.opened) {
      await store.write(id, JSON.stringify({ ...batch, note }))
    }
  })
}
