import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import type { DeviceStore } from '../device-store/device-store-contract'
import { draftFileId } from '../device-store/device-store-files'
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
  UNDECODED_DRAFTS,
  workspaceDraftRowKey,
  type WorkspaceDraftScope
} from './durable-draft-rows'
import {
  documentEditDraftSchema,
  markdownDraftIndexKey,
  markdownTabDraftKey,
  parseIndexEntries,
  withOlderEditDraft,
  type DocumentEditDraft
} from './markdown-draft-index'

export type LostDraft = {
  id: string
  /** The workspace it was typed in, and the document where it was one; empty when that isn't known. */
  title: string
  text: string
  attachments: number
  /** `changed`: it, an attachment or a queued message is no longer as shown, so all of it stays. */
  remove: () => Promise<'removed' | 'changed' | 'failed'>
}
export type LostDrafts = {
  drafts: readonly LostDraft[]
  /** Some others couldn't be read now. */
  hasFailed: boolean
  /** Those that were read and don't open, which another try may still change. */
  unopened: readonly string[]
  /** Those that are damaged for good. */
  damaged: readonly string[]
}
export type FormerWorkspace = NonNullable<StoredHostProfile['formerWorkspaces']>[number]
/** `whole`: all that is stored of it. */
type Found = { text: string; attachments: number; whole: string }
type Kind = {
  found: (value: unknown) => ReadonlyMap<string, Found>
  /** The value with one draft taken out; null when nothing is left. */
  without: (value: unknown, id: string) => unknown
}
/** One place a draft is stored in, and what was there. */
type Copy = { place: Place; part: string; whole: string }
type Known = Omit<Place, 'title'> & { document: string }
type Place = { key: string; isSealed: boolean; kind: Kind; title: string; workspace: string }
type Store = Pick<DeviceStore, 'read' | 'write' | 'draftKeys'>
type MergedHost = Pick<StoredHostProfile, 'id' | 'mergedFrom' | 'formerWorkspaces'>

const only = (value: unknown, text: string, attachments = 0) =>
  new Map<string, Found>(
    text.trim() || attachments > 0
      ? [['', { text, attachments, whole: JSON.stringify(value) }]]
      : []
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
  found: (value) => {
    const fields = Object.entries(fieldsSchema.safeParse(value).data ?? {})
    // A comment also keeps the id it was last sent with.
    const typed = fields.filter(([name]) => !name.startsWith('posting:'))
    return only(value, typed.map(([, text]) => text).join('\n\n'))
  },
  without: () => null
}
/** Some of a form's fields; the others say what it is about. */
const fieldsNamed = (...names: string[]): Kind => ({
  ...FIELDS,
  found: (value) => {
    const fields = fieldsSchema.safeParse(value).data ?? {}
    return only(value, names.flatMap((name) => fields[name] || []).join('\n\n'))
  }
})
const parsed = <T>(schema: z.ZodType<T>, json = ''): T | undefined => {
  try {
    return schema.safeParse(JSON.parse(json)).data
  } catch {
    return undefined
  }
}
const launcherTextSchema = z.object({
  prompt: z.string().default(''),
  note: z.string().default(''),
  attachments: z.string().default('')
})
/** What is typed for a new workspace, and what was sent without an answer yet. */
const LAUNCHER: Kind = {
  found: (value) => {
    const fields = fieldsSchema.safeParse(value).data ?? {}
    const sent = parsed(z.array(launcherTextSchema), fields.sending) ?? []
    const all = [...sent, launcherTextSchema.parse(fields)]
    const text = all.flatMap(({ prompt, note }) => [prompt, note]).filter((one) => one.trim())
    const files = all.flatMap(({ attachments }) => parsed(z.array(z.unknown()), attachments) ?? [])
    return only(value, text.join('\n\n'), files.length)
  },
  without: () => null
}
/** The reason typed for a request, after the name of its chat. */
const APPROVAL: Kind = {
  found: (value) => {
    const { words = '' } = fieldsSchema.safeParse(value).data ?? {}
    return only(value, words.slice(words.lastIndexOf('\0') + 1))
  },
  without: () => null
}

const editsOf = (value: unknown): [string, DocumentEditDraft][] => {
  const draft = documentEditDraftSchema.safeParse(value).data
  const edits = [draft, draft?.older].flatMap((one) => (one ? [withOlderEditDraft(one, null)] : []))
  return edits.map((one) => [JSON.stringify(one), one])
}
/** The newest edits and those they were typed over are listed and removed one by one. */
const DOCUMENT: Kind = {
  found: (value) =>
    new Map(
      editsOf(value).flatMap(([id, { content }]) =>
        content.trim() ? [[id, { text: content, attachments: 0, whole: id }] as const] : []
      )
    ),
  without: (value, id) => {
    const [newest, older] = editsOf(value).filter(([one]) => one !== id)
    return newest ? withOlderEditDraft(newest[1], older?.[1] ?? null) : null
  }
}

/** What is listed of the drafts the phone has the key of. */
const KINDS: Readonly<Record<string, Kind>> = {
  chat: CHAT,
  commit: FIELDS,
  reviewNote: FIELDS,
  fileNote: FIELDS,
  prComment: FIELDS,
  taskComment: FIELDS,
  prCreate: fieldsNamed('title', 'body'),
  prEdit: fieldsNamed('text'),
  markdownTab: DOCUMENT,
  fileEdit: DOCUMENT,
  workspaceCreate: LAUNCHER,
  botAutomation: FIELDS,
  approvalWords: APPROVAL
}

const TABS = 'draft:markdownTab:'
const TAB_INDEX = 'draft:markdownTabIndex:'

/** What a draft's key says of its place (durable-draft-rows.ts); a hashed one says only its kind. */
function placeOf(key: string, hostId: string): Known | null {
  const [, name = ''] = key.split(':', 2)
  const kind = Object.hasOwn(KINDS, name) ? KINDS[name] : undefined
  if (!kind) {
    return null
  }
  const rest = key.slice(`draft:${name}:`.length)
  const own = { key, isSealed: true, kind, document: '' }
  if (name === 'chat') {
    return { ...own, workspace: rest.startsWith('#') ? '' : rest.slice(0, -1) }
  }
  const at = rest.indexOf(`:${hostId}:`)
  if (at === -1) {
    return { ...own, workspace: '' }
  }
  const isFile = name === 'fileEdit' || name === 'fileNote'
  const document = isFile
    ? rest
        .slice(at)
        .split(/[\\/:]/)
        .pop()!
    : ''
  return { ...own, workspace: rest.slice(0, at), document }
}

function workspaceName({ id, name }: FormerWorkspace): string {
  return name || id.split('::').pop()!.split(/[\\/]/).findLast(Boolean) || id
}

function scopesOf(hostId: string, { id, executionHost }: FormerWorkspace): WorkspaceDraftScope[] {
  const scope = { hostId, worktreeId: id }
  return executionHost ? [scope, { ...scope, executionHost }] : [scope]
}

/** The drafts still kept under the hosts merged into this one, where nothing else writes. Only `remove`
 *  changes any. Rejects while none can be read. Those saved by versions that didn't name them are
 *  looked for in the workspaces that are known, `seen` being the ones the host has now. */
export async function findLostDrafts(
  store: Store,
  { id, mergedFrom = [], formerWorkspaces = [] }: MergedHost,
  seen: readonly FormerWorkspace[] = []
): Promise<LostDrafts> {
  const kept = (await hostWorkspaceIds(id)).map((workspace) => ({ id: workspace }))
  const known = [...formerWorkspaces, ...seen, ...kept]
  const ends = await Promise.allSettled(
    mergedFrom.map((hostId) => draftsUnder(store, hostId, known))
  )
  const found = ends.flatMap((end) => (end.status === 'fulfilled' ? [end.value] : []))
  if (found.length === 0 && ends.length > 0) {
    throw new Error('the drafts can not be read now')
  }
  return {
    drafts: found.flatMap(({ drafts }) => drafts),
    hasFailed: found.length < ends.length || found.some(({ hasFailed }) => hasFailed),
    unopened: found.flatMap(({ unopened }) => unopened),
    damaged: found.flatMap(({ damaged }) => damaged)
  }
}

// Everything else that is stored waits for a read, so a long one is split.
const KEYS_PER_READ = 64

async function draftsUnder(
  store: Store,
  hostId: string,
  known: readonly FormerWorkspace[]
): Promise<LostDrafts> {
  const byId = new Map<string, FormerWorkspace>()
  for (const workspace of [...known, ...(await hostWorkspaceIds(hostId)).map((id) => ({ id }))]) {
    byId.set(workspace.id, { ...workspace, ...byId.get(workspace.id) })
  }
  const workspaces = [...byId.values()]

  let hasFailed = false
  const unopened = new Set<string>()
  const damaged = new Set<string>()
  // Without those that can't be read.
  async function readSealed(keys: readonly string[]): Promise<Map<string, string | null>> {
    const values = new Map<string, string | null>()
    for (let from = 0; from < keys.length; from += KEYS_PER_READ) {
      const some = keys.slice(from, from + KEYS_PER_READ)
      const read = await store.read(hostId, 'draft', some)
      const reads = read.status === 'ok' ? read : read.reads
      if (!reads) {
        throw new Error('the drafts can not be read now')
      }
      some.forEach((key, at) => {
        if (reads.failed?.includes(key)) {
          hasFailed = true
        } else if (reads.unread?.includes(key)) {
          unopened.add(draftFileId(hostId, key))
        } else {
          values.set(key, reads.values[at] ?? null)
        }
      })
    }
    return values
  }

  /** Null for one that isn't there, undefined for one that is and can't be read. */
  async function readAll(places: readonly Pick<Place, 'key' | 'isSealed'>[]): Promise<unknown[]> {
    const sealedKeys = places.flatMap(({ key, isSealed }) => (isSealed ? [key] : []))
    const sealed = await readSealed(sealedKeys)
    const others = places.flatMap(({ key, isSealed }) => (isSealed ? [] : [key]))
    const plain = new Map(others.length > 0 ? await AsyncStorage.multiGet(others) : [])
    return places.map(({ key, isSealed }) => {
      const raw = (isSealed ? sealed : plain).get(key)
      if (raw == null) {
        return raw
      }
      try {
        const value = isSealed ? decodeDeviceStoreValue(raw) : JSON.parse(raw)
        if (value !== undefined) {
          return value
        }
      } catch {
        // Said below.
      }
      damaged.add(draftFileId(hostId, key))
      return undefined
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
    if (values.includes(undefined)) {
      return 'failed'
    }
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
  const listed = new Set(all.map(({ key }) => key))
  const scanned = await store.draftKeys(hostId)
  const keys = scanned?.keys ?? []
  const tabIndexes = keys.filter((key) => key.startsWith(TAB_INDEX))
  const titles = await readAll(tabIndexes.map((key) => ({ key, isSealed: true })))
  const tabs = new Map(
    titles.flatMap((index, at) =>
      parseIndexEntries(index).map((entry) => [
        `${TABS}${tabIndexes[at]!.slice(TAB_INDEX.length)}${entry.tabId}`,
        entry.title || entry.relativePath
      ])
    )
  )
  for (const key of keys) {
    const place = listed.has(key) ? null : placeOf(key, hostId)
    if (place) {
      const { workspace: id, document } = place
      const workspace = id ? workspaceName(byId.get(id) ?? { id }) : ''
      const name = tabs.get(key) ?? document
      all.push({ ...place, title: [workspace, name].filter(Boolean).join(' · ') })
    }
  }
  const values = await readAll(all)

  const drafts = new Map<string, LostDraft & { copies: Copy[] }>()
  all.forEach((place, at) => {
    for (const [part, { text, attachments, whole }] of place.kind.found(values[at])) {
      // The same chat may be in the older slot too, as one draft.
      const chat = place.kind === CHAT && place.workspace ? '' : place.key
      const id = JSON.stringify([hostId, place.workspace, chat, part, whole])
      const copies = [...(drafts.get(id)?.copies ?? []), { place, part, whole }]
      const remove = () => removeCopies(copies)
      drafts.set(id, { id, title: place.title, text, attachments, copies, remove })
    }
  })
  if (!scanned && drafts.size === 0) {
    throw new Error('the drafts can not be read now')
  }
  return {
    drafts: [...drafts.values()].map(({ copies: _copies, ...draft }) => draft),
    hasFailed: hasFailed || !scanned || scanned.hasFailed,
    unopened: [...new Set([...unopened, ...(scanned?.unopened ?? [])])],
    damaged: [
      ...damaged,
      ...(scanned?.aside ?? []),
      ...keys.filter((key) => key.startsWith(UNDECODED_DRAFTS))
    ]
  }
}
