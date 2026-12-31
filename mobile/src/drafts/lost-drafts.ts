import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import type { DeviceStore } from '../device-store/device-store-contract'
import {
  decodeDeviceStoreValue,
  encodeDeviceStoreValue
} from '../device-store/device-store-value-codec'
import { mutateStoredHosts } from '../host-catalog/host-list-mutation-queue'
import type { StoredHostProfile } from '../host-catalog/host-profile'
import { workspaceScopedKey } from '../mobile-web-shell/page-storage/page-storage-keys'
import {
  parseSavedDrafts,
  savedDraftsValue
} from '../session/native-chat/composer/drafts/mobile-native-chat-saved-drafts'
import { appKey } from '../storage/app-storage-names'
import { persistMirrored } from '../storage/mirrored-storage-keys'
import {
  durableDraftRowKey,
  workspaceDraftRowKey,
  type WorkspaceDraftScope
} from './durable-draft-rows'
import {
  documentEditDraftSchema,
  markdownDraftIndexKey,
  markdownTabDraftKey,
  parseIndexEntries
} from './markdown-draft-index'

export type LostDraft = {
  id: string
  /** The workspace it was typed in, and the document where it was one. */
  title: string
  text: string
  attachments: number
  /** False when it could not be taken off, or has changed since. */
  remove: () => Promise<boolean>
}
type FormerWorkspace = NonNullable<StoredHostProfile['formerWorkspaces']>[number]
type Found = { text: string; attachments: number }
type Kind = {
  found: (value: unknown) => ReadonlyMap<string, Found>
  /** The value with one draft taken out; null when nothing is left. */
  without: (value: unknown, id: string) => unknown
}
type Place = { key: string; isSealed: boolean; kind: Kind; title: string; workspace: string }

const only = (text: string) =>
  text.trim() ? new Map([['', { text, attachments: 0 }]]) : new Map<string, Found>()

const CHAT: Kind = {
  found: (value) =>
    new Map(
      [...parseSavedDrafts(value)].flatMap(([tab, draft]) => {
        const parts = [draft, ...draft.inFlight, ...(draft.queued ?? [])]
        const text = parts.flatMap((part) => part.text || []).join('\n\n')
        const attachments = parts.reduce(
          (sum, part) => sum + part.images.length + part.files.length,
          0
        )
        return text.trim() || attachments > 0 ? [[tab, { text, attachments }] as const] : []
      })
    ),
  without: (value, tab) => {
    const drafts = parseSavedDrafts(value)
    drafts.delete(tab)
    return savedDraftsValue(drafts)
  }
}
const fieldsSchema = z.record(z.string(), z.string())
const FIELDS: Kind = {
  found: (value) => only(Object.values(fieldsSchema.safeParse(value).data ?? {}).join('\n\n')),
  without: () => null
}
const DOCUMENT: Kind = {
  found: (value) => only(documentEditDraftSchema.safeParse(value).data?.content ?? ''),
  without: () => null
}

function workspaceName({ id, name }: FormerWorkspace): string {
  return name || id.split('::').pop()!.split(/[\\/]/).findLast(Boolean) || id
}

function scopesOf(hostId: string, { id, executionHost }: FormerWorkspace): WorkspaceDraftScope[] {
  const scope = { hostId, worktreeId: id }
  return executionHost ? [scope, { ...scope, executionHost }] : [scope]
}

/** The drafts kept for workspaces that `known`, all a connected host has now, doesn't list. Rejects while
 *  they can't be read. Edits to files, pull request texts and comments are stored by names it can't tell. */
export async function findLostDrafts(
  store: Pick<DeviceStore, 'read' | 'write'>,
  { id: hostId, formerWorkspaces = [] }: Pick<StoredHostProfile, 'id' | 'formerWorkspaces'>,
  known: ReadonlySet<string>
): Promise<LostDraft[]> {
  const lost = formerWorkspaces.filter(({ id }) => !known.has(id))
  if (lost.length === 0) {
    return []
  }

  async function readAll(places: readonly Pick<Place, 'key' | 'isSealed'>[]): Promise<unknown[]> {
    const sealedKeys = places.flatMap(({ key, isSealed }) => (isSealed ? [key] : []))
    const read = await store.read(hostId, 'draft', sealedKeys)
    if (read.status !== 'ok') {
      throw new Error('the drafts can not be read now')
    }
    const sealed = new Map(sealedKeys.map((key, at) => [key, read.values[at] ?? null]))
    const others = places.flatMap(({ key, isSealed }) => (isSealed ? [] : [key]))
    const plain = new Map(others.length > 0 ? await AsyncStorage.multiGet(others) : [])
    return places.map(({ key, isSealed }) => {
      const raw = (isSealed ? sealed : plain).get(key)
      try {
        return raw == null ? null : isSealed ? decodeDeviceStoreValue(raw) : JSON.parse(raw)
      } catch {
        return null
      }
    })
  }

  async function write({ key, isSealed }: Place, value: unknown): Promise<boolean> {
    if (!isSealed) {
      await persistMirrored(key, value === null ? null : JSON.stringify(value))
      return true
    }
    const encoded = value === null ? null : encodeDeviceStoreValue(value)
    return (await store.write(hostId, 'draft', [{ key, value: encoded }])).written
  }

  const places = lost.flatMap((workspace): Place[] => {
    const { id } = workspace
    const own = { title: workspaceName(workspace), workspace: id }
    const legacy = workspaceScopedKey(appKey('terminalDrafts:'), hostId, id)
    return [
      { ...own, key: durableDraftRowKey('chat', id, ''), isSealed: true, kind: CHAT },
      { ...own, key: legacy, isSealed: false, kind: CHAT },
      ...scopesOf(hostId, workspace).flatMap((scope) =>
        ['commit', 'reviewNote'].map((name) => ({
          ...own,
          key: workspaceDraftRowKey(name, scope, ''),
          isSealed: true,
          kind: FIELDS
        }))
      )
    ]
  })
  const scopes = lost.flatMap((workspace) =>
    scopesOf(hostId, workspace).map((scope) => ({ scope, workspace }))
  )
  const indexes = await readAll(
    scopes.map(({ scope }) => ({ key: markdownDraftIndexKey(scope), isSealed: true }))
  )
  const documents = scopes.flatMap(({ scope, workspace }, at) =>
    parseIndexEntries(indexes[at]).map((entry): Place => {
      const document = entry.title || entry.relativePath
      return {
        key: markdownTabDraftKey(scope, entry.tabId),
        isSealed: true,
        kind: DOCUMENT,
        title: [workspaceName(workspace), document].filter(Boolean).join(' · '),
        workspace: workspace.id
      }
    })
  )
  const all = [...places, ...documents]
  const values = await readAll(all)

  const drafts = new Map<string, LostDraft>()
  const holding = new Set<string>()
  all.forEach((place, at) => {
    for (const [part, { text, attachments }] of place.kind.found(values[at])) {
      holding.add(place.workspace)
      const remove = async () => {
        const [now] = await readAll([place])
        const found = place.kind.found(now).get(part)
        // Gone already is as good; other text than was shown stays.
        return (
          !found || (found.text === text && (await write(place, place.kind.without(now, part))))
        )
      }
      // The same chat may be in the older slot too, as one draft.
      const id = JSON.stringify([place.workspace, place.kind === CHAT ? '' : place.key, part, text])
      const twin = drafts.get(id)
      drafts.set(id, {
        id,
        title: place.title,
        text,
        attachments,
        remove: twin ? async () => (await twin.remove()) && remove() : remove
      })
    }
  })
  const empty = new Set(lost.flatMap(({ id }) => (holding.has(id) ? [] : [id])))
  if (empty.size > 0) {
    await mutateStoredHosts((hosts) =>
      hosts.map((host) =>
        host.id === hostId
          ? { ...host, formerWorkspaces: host.formerWorkspaces?.filter(({ id }) => !empty.has(id)) }
          : host
      )
    )
  }
  return [...drafts.values()]
}
