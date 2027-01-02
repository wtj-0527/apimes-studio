import type { ShareTarget } from './share-targets'
import { selectionKey } from './share-directory'
import { randomV4Uuid } from '../platform/random-v4-uuid'
import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { serialize, read, index, all, saveSnapshot } from './share-storage'
export { storage, publishSnapshot } from './share-storage'
import {
  retainedBatch,
  sameChat,
  shareVerb,
  targetSchema,
  validateItems,
  type Batch,
  type Target,
  type ShareReply
} from './model'
import { loadHostCatalog, loadKeptHosts } from '../host-catalog/host-store'

// A persisted external choice must pass the live host check again after a restart or reconnect.
const verified = new Map<string, { target: Target; current: () => boolean }>()
function needsVerification(batch: Batch) {
  if (batch.opened || !batch.target || (!batch.intent && batch.presentation !== 'new')) {
    return false
  }
  const approval = verified.get(batch.id)
  return !approval || !sameChat(approval.target, batch.target) || !approval.current()
}

function recoveryIntent(batch: Batch, target: Target) {
  const intent = batch.intent ?? { hostId: target.hostId, key: selectionKey(target) }
  return { ...intent, resolved: target }
}

export function dismissShare(id: string) {
  return serialize(async (store) => {
    const batch = await read(store, id)
    if (
      batch &&
      !batch.target &&
      (!batch.intent || (batch.reselect && batch.presentation === 'shown'))
    ) {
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

// A visible picker belongs to this process. A restart must reclaim even a shown reselection.
let shownReselection: string | undefined
function pendingPicker(batch: Batch, hasHosts: boolean) {
  if (batch.reselect && !batch.target) {
    return hasHosts && (batch.presentation !== 'shown' || shownReselection !== batch.id)
  }
  return !!batch.intent || (hasHosts && batch.presentation === 'choosing' && !batch.target)
}

/** `arrival` takes only a new share, for when another one is already on screen. */
export function refreshInbox(trigger: 'foreground' | 'arrival' | 'cleanup' = 'cleanup') {
  return serialize(async (store) => {
    const hosts = await loadHostCatalog()
    await saveSnapshot(
      store,
      hosts.map(({ id, name }) => ({ id, name, updated: 0, rows: [] }))
    ).catch(() => console.warn('[share] snapshot cleanup failed'))
    // One merged just now is off the list a moment before its shares move.
    const names = new Map(
      (await loadKeptHosts()).flatMap(({ id, name, merging }) =>
        [id, ...(merging ? [merging.hostId] : [])].map((each) => [each, name] as const)
      )
    )
    const targets = (await index(store)).flatMap((t) =>
      names.has(t.hostId) ? [{ ...t, computer: names.get(t.hostId)! }] : []
    )
    await store.write('index', JSON.stringify(targets))
    const batches: Batch[] = []
    const stored = await all(store)
    const pending = new Set(stored.filter((b) => !b.opened).map((b) => b.id))
    for (const id of verified.keys()) {
      if (!pending.has(id)) {
        verified.delete(id)
      }
    }
    for (const b of stored) {
      let next = retainedBatch(b, new Set(names.keys()), Date.now())
      if (!next) {
        await store.remove(b.id)
      } else {
        if (trigger !== 'cleanup' && needsVerification(next) && next.target) {
          const { target } = next
          next = {
            ...next,
            target: undefined,
            intent: recoveryIntent(next, target),
            presentation: 'new'
          }
        }
        if (next !== b) {
          await store.write(b.id, JSON.stringify(next))
        }
        if (
          !next.opened &&
          (next.presentation === 'new' ||
            (trigger === 'foreground' && pendingPicker(next, hosts.length > 0)))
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
      shownReselection = first.reselect ? first.id : undefined
    }
    return {
      targets: targets.filter((t) => hosts.some((h) => h.id === t.hostId)),
      batches: first ? [first] : [],
      hosts: hosts.map(({ id, name, lastConnected, credentialStatus }) => ({
        id,
        name,
        lastConnected,
        credentialStatus
      }))
    }
  })
}
export function stageChoice(
  batch: Batch,
  attempt?: { created: number; agent: string },
  resume = false
) {
  return serialize(async (store) => {
    const existing = await read(store, batch.id)
    if (
      !existing ||
      existing.target ||
      !batch.intent ||
      (resume && (existing.reselect || existing.intent?.key !== batch.intent.key)) ||
      !(await loadHostCatalog()).some((h) => h.id === batch.intent?.hostId)
    ) {
      throw new Error('Share unavailable')
    }
    const key = batch.intent.key
    const attempts = attempt ? { ...existing.attempts, [key]: attempt } : existing.attempts
    await store.write(batch.id, JSON.stringify({ ...batch, attempts, presentation: 'choosing' }))
    return attempts?.[key]
  })
}
export async function bindHomeSession(batch: Batch, target: ShareTarget) {
  const resolved = targetSchema.parse(target)
  const intent = { hostId: target.hostId, key: selectionKey(target), resolved }
  const bound = { ...batch, intent, reselect: true }
  await stageChoice(bound)
  return bound
}

function acceptsResolution(intent: Batch['intent'], target: ShareTarget) {
  if (!intent) {
    return !target.bot
  }
  if (intent.resolved && !sameChat(intent.resolved, target)) {
    return false
  }
  return !target.bot || intent.key === selectionKey(target)
}

export function choose(batch: Batch, target: ShareTarget, current?: () => boolean) {
  return serialize(async (store) => {
    const existing = await read(store, batch.id)
    if (
      !existing ||
      existing.target ||
      !target.sessionId ||
      !acceptsResolution(existing.intent, target) ||
      (batch.intent &&
        (existing.intent?.key !== batch.intent.key ||
          batch.intent.hostId !== target.hostId ||
          existing.intent.hostId !== target.hostId)) ||
      !(await loadHostCatalog()).some((h) => h.id === target.hostId)
    ) {
      throw new Error('Share expired')
    }
    if (current && !current()) {
      throw new Error('Share unavailable')
    }
    const resolved = targetSchema.parse(target)
    const intent =
      batch.intent && target.bot
        ? { ...batch.intent, key: selectionKey(target), resolved }
        : batch.intent
    const items = batch.items.filter((i) => !i.error)
    await store.write(
      batch.id,
      JSON.stringify({ ...batch, reselect: undefined, intent, target: resolved, items })
    )
    if (current) {
      verified.set(batch.id, { target: resolved, current })
    }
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
            await (b.intent && !b.opened
              ? store.write(
                  b.id,
                  JSON.stringify({
                    ...b,
                    target: undefined,
                    reselect: true,
                    presentation: 'choosing'
                  })
                )
              : store.remove(b.id))
          }
        }
        return {}
      }
      const host = (await loadHostCatalog()).find((h) => h.id === hostId)
      if (!host) {
        return {}
      }
      const batches = (await all(store)).filter(
        (b) => b.target && sameChat(b.target, dest) && !needsVerification(b)
      )
      const metadata = batches[0]?.target ?? current.find((t) => sameChat(t, dest))
      const target = targetSchema.parse({
        ...metadata,
        ...dest,
        used: Date.now(),
        computer: host.name
      })
      await store
        .write('index', JSON.stringify([target, ...others].slice(0, 100)))
        .catch(() => console.warn('[share] visit write failed'))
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
    if (!batch?.target || !sameChat(batch.target, dest) || needsVerification(batch)) {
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
