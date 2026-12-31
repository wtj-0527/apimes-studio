import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import type { DeviceStore } from '../device-store/device-store-contract'
import {
  decodeDeviceStoreValue,
  encodeDeviceStoreValue
} from '../device-store/device-store-value-codec'
import type { StoredHostProfile } from '../host-catalog/host-profile'
import { workspaceScopedKey } from '../mobile-web-shell/page-storage/page-storage-keys'
import { hostWorkspaceIds } from '../mobile-web-shell/page-storage/removed-host-page-storage'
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
  /** `changed`: it, an attachment or a queued message is no longer as shown, so all of it stays. */
  remove: () => Promise<'removed' | 'changed' | 'failed'>
}
type FormerWorkspace = NonNullable<StoredHostProfile['formerWorkspaces']>[number]
/** `whole`: all that is stored of it. */
type Found = { text: string; attachments: number; whole: string }
type Kind = {
  found: (value: unknown) => ReadonlyMap<string, Found>
  /** The value with one draft taken out; null when nothing is left. */
  without: (value: unknown, id: string) => unknown
}
/** One place a draft is stored in, and what was there. */
type Copy = { place: Place; part: string; whole: string }
type Place = { key: string; isSealed: boolean; kind: Kind; title: string; workspace: string }
type Store = Pick<DeviceStore, 'read' | 'write'>
type MergedHost = Pick<StoredHostProfile, 'mergedFrom' | 'formerWorkspaces'>

const only = (value: unknown, text: string) =>
  new Map<string, Found>(
    text.trim() ? [['', { text, attachments: 0, whole: JSON.stringify(value) }]] : []
  )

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
        return text.trim() || attachments > 0
          ? [[tab, { text, attachments, whole: JSON.stringify(draft) }] as const]
          : []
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
  found: (value) =>
    only(value, Object.values(fieldsSchema.safeParse(value).data ?? {}).join('\n\n')),
  without: () => null
}
const DOCUMENT: Kind = {
  found: (value) => only(value, documentEditDraftSchema.safeParse(value).data?.content ?? ''),
  without: () => null
}

function workspaceName({ id, name }: FormerWorkspace): string {
  return name || id.split('::').pop()!.split(/[\\/]/).findLast(Boolean) || id
}

function scopesOf(hostId: string, { id, executionHost }: FormerWorkspace): WorkspaceDraftScope[] {
  const scope = { hostId, worktreeId: id }
  return executionHost ? [scope, { ...scope, executionHost }] : [scope]
}

/** The drafts still kept under the hosts merged into this one, where nothing else writes. Only `remove`
 *  changes any. Rejects while they can't be read. Edits to files, pull request texts and comments are
 *  stored by names it can't tell. */
export async function findLostDrafts(
  store: Store,
  { mergedFrom = [], formerWorkspaces = [] }: MergedHost
): Promise<LostDraft[]> {
  const found = await Promise.all(
    mergedFrom.map((hostId) => draftsUnder(store, hostId, formerWorkspaces))
  )
  return found.flat()
}

async function draftsUnder(
  store: Store,
  hostId: string,
  named: readonly FormerWorkspace[]
): Promise<LostDraft[]> {
  const others = new Set(await hostWorkspaceIds(hostId))
  named.forEach(({ id }) => others.delete(id))
  const workspaces = [...named, ...[...others].map((id): FormerWorkspace => ({ id }))]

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

  async function removeCopies(copies: readonly Copy[]): ReturnType<LostDraft['remove']> {
    const values = await readAll(copies.map(({ place }) => place))
    const now = copies.map(({ place, part }, at) => place.kind.found(values[at]).get(part))
    // Gone already is as good.
    if (now.some((found, at) => found && found.whole !== copies[at]!.whole)) {
      return 'changed'
    }
    for (const [at, { place, part }] of copies.entries()) {
      if (now[at] && !(await write(place, place.kind.without(values[at], part)))) {
        return 'failed'
      }
    }
    return 'removed'
  }

  const places = workspaces.flatMap((workspace): Place[] => {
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
  const scopes = workspaces.flatMap((workspace) =>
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

  const drafts = new Map<string, LostDraft & { copies: Copy[] }>()
  all.forEach((place, at) => {
    for (const [part, { text, attachments, whole }] of place.kind.found(values[at])) {
      // The same chat may be in the older slot too, as one draft.
      const chat = place.kind === CHAT ? '' : place.key
      const id = JSON.stringify([hostId, place.workspace, chat, part, whole])
      const copies = [...(drafts.get(id)?.copies ?? []), { place, part, whole }]
      const remove = () => removeCopies(copies)
      drafts.set(id, { id, title: place.title, text, attachments, copies, remove })
    }
  })
  return [...drafts.values()].map(({ copies: _copies, ...draft }) => draft)
}
