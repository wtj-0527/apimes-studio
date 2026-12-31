import { createHash, randomUUID } from 'node:crypto'
import { link, open, readFile, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { hasErrorCode } from '#shared/errors/errno-code'
import { renameFileWithWindowsRetryAsync } from '#shared/file-write/windows-retry-file-operations'
import {
  CHAT_FILE_NOT_RESTORABLE_ERROR,
  parseChatFileWriter,
  type ChatFileWriter
} from '#shared/chat-files/chat-file-edit'
import {
  AGENT_SESSION_ATTACHMENT_PART_FILE,
  isAgentSessionAttachmentPartFile
} from '../agent-session-attachment-references'

const MANIFEST = 'manifest.json'
const SHOWN_VERSIONS_MAX = 10
// Texts between two shown versions, kept a while so an edit started from one can still be merged.
const FOLDED_VERSIONS_MAX = 20
const VERSIONS_BYTES_MAX = 200 * 1024 * 1024
const SAME_SITTING_MS = 10 * 60 * 1000
const VERSION_FILE = /^(\d+)-([0-9a-f]{64})$/

export type KeptVersion = {
  revision: number
  sha256: string
  size: number
  at: number
  by: ChatFileWriter
  /** When the run of saves it closes began. */
  since?: number | undefined
  /** Replaced within one person's run of saves, so it isn't listed. */
  folded?: true | undefined
  /** Text that never became the chat's file. */
  aside?: true | undefined
}

/** One writer's editors: the newest attempt seen of each, and the last one that landed. */
export type WriterAttempts = {
  writer: string
  /** How often the editors below were dropped to make room. */
  cleared: number
  editors: { key: string; seen: number; landed?: { n: number; mine: number } | undefined }[]
}

/** `mine` is the version with the text as sent, when `pending` itself is a merge of it. */
export type PendingVersion = KeptVersion & {
  attempt?: { key: string; n: number; mine: number } | undefined
}

/** Tells a file nobody has written since from one that must be read again. */
export type DiskMark = { mtimeMs: number; size: number; ino: number }

export type ChatFileManifest = {
  v: 1
  name: string
  /** The version the chat's file holds. */
  head: number
  versions: KeptVersion[]
  /** The version each chat's agent last heard of. */
  told: Record<string, number>
  /** Being put in the chat's file; a stop before it is settled leaves it here. */
  pending?: PendingVersion | undefined
  attempts?: WriterAttempts[] | undefined
  /** New for every list that doesn't know all attempts made before it. */
  era?: string | undefined
  /** The chat's file when it was last known to hold `head`. */
  disk?: DiskMark | undefined
}

const writerSchema = lazyZodSchema(() =>
  z.unknown().transform((value, ctx): ChatFileWriter => {
    const by = parseChatFileWriter(value)
    if (!by) {
      ctx.addIssue({ code: 'custom', message: 'Unknown writer' })
      return z.NEVER
    }
    return by
  })
)
const ManifestSchema = lazyZodSchema(() => {
  const version = z.object({
    revision: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size: z.number().int().nonnegative(),
    at: z.number(),
    by: writerSchema,
    since: z.number().optional(),
    folded: z.literal(true).optional(),
    aside: z.literal(true).optional()
  })
  return z
    .object({
      v: z.literal(1),
      name: z.string().min(1),
      head: z.number().int().nonnegative(),
      versions: z.array(version).min(1),
      told: z.record(z.string(), z.number().int()),
      pending: version
        .extend({
          attempt: z
            .object({ key: z.string(), n: z.number().int(), mine: z.number().int() })
            .optional()
        })
        .optional(),
      attempts: z
        .array(
          z.object({
            writer: z.string(),
            cleared: z.number().int(),
            editors: z.array(
              z.object({
                key: z.string(),
                seen: z.number().int(),
                landed: z.object({ n: z.number().int(), mine: z.number().int() }).optional()
              })
            )
          })
        )
        .optional(),
      era: z.string().optional(),
      disk: z.object({ mtimeMs: z.number(), size: z.number(), ino: z.number() }).optional()
    })
    .refine(({ head, versions }) => versions.some(({ revision }) => revision === head))
})

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

export const versionFileName = ({ revision, sha256 }: KeptVersion): string =>
  `${revision}-${sha256}`

/** Null when no original was kept; a damaged or missing list is rebuilt from the kept texts. */
export async function readChatFileManifest(
  folder: string,
  name: string
): Promise<ChatFileManifest | null> {
  const text = await readManifestText(folder)
  const manifest = text === null ? null : parseManifest(text)
  if (manifest) {
    return manifest
  }
  const versions = await keptVersionsIn(folder)
  // Without the original nothing may be written again, so what is there stays as it is.
  if (!(await holdsOriginal(folder, versions))) {
    return null
  }
  if (text !== null) {
    await rename(join(folder, MANIFEST), join(folder, `${MANIFEST}.damaged-${Date.now()}`))
  }
  const newest = versions.at(-1)
  if (!newest) {
    return null
  }
  return commitChatFileManifest(folder, {
    v: 1,
    name,
    head: newest.revision,
    versions,
    told: {},
    // Which attempts made them was only in the list.
    era: randomUUID()
  })
}

/** The same, but only while the file as it was sent is there and whole; asked before every write.
 *  Rejects when that can't be told now. */
export async function readEditableChatFile(
  folder: string,
  name: string
): Promise<ChatFileManifest | null> {
  const manifest = await readChatFileManifest(folder, name)
  return manifest && (await holdsOriginal(folder, manifest.versions)) ? manifest : null
}

async function holdsOriginal(folder: string, versions: readonly KeptVersion[]): Promise<boolean> {
  const original = versions.find(({ revision }) => revision === 0)
  if (!original) {
    return false
  }
  try {
    return sha256(await readFile(join(folder, versionFileName(original)))) === original.sha256
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return false
    }
    throw error
  }
}

/** Whether earlier texts of a file are still there, with or without their list. */
export async function hasChatFileHistory(folder: string): Promise<boolean> {
  const names = await readdir(folder).catch((error: unknown) => {
    if (isDefinitiveAbsence(error)) {
      return []
    }
    throw error
  })
  return names.some((name) => !isAgentSessionAttachmentPartFile(name))
}

/** The name of the file a folder's versions are of; null when its list can't say. */
export async function versionedFileName(folder: string): Promise<string | null> {
  const text = await readManifestText(folder).catch(() => null)
  return (text === null ? null : parseManifest(text))?.name ?? null
}

async function readManifestText(folder: string): Promise<string | null> {
  try {
    return await readFile(join(folder, MANIFEST), 'utf8')
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return null
    }
    throw error
  }
}

function parseManifest(text: string): ChatFileManifest | null {
  try {
    return ManifestSchema.parse(JSON.parse(text))
  } catch {
    return null
  }
}

async function keptVersionsIn(folder: string): Promise<KeptVersion[]> {
  const entries = await readdir(folder).catch((error: unknown) => {
    if (isDefinitiveAbsence(error)) {
      return []
    }
    throw error
  })
  const found = await Promise.all(
    entries.map(async (entry): Promise<KeptVersion[]> => {
      const [, revision, sha256] = VERSION_FILE.exec(entry) ?? []
      if (revision === undefined || sha256 === undefined) {
        return []
      }
      const { size, mtimeMs } = await stat(join(folder, entry))
      const by = Number(revision) === 0 ? { by: 'sent' as const } : { by: 'outside' as const }
      return [{ revision: Number(revision), sha256, size, at: Math.round(mtimeMs), by }]
    })
  )
  return found.flat().toSorted((a, b) => a.revision - b.revision)
}

/** The only way a list is written: within its limits, and leaving no text on the disk it doesn't name. */
export async function commitChatFileManifest(
  folder: string,
  manifest: ChatFileManifest
): Promise<ChatFileManifest> {
  const settled = prunedVersions(manifest)
  await writeDurably(folder, MANIFEST, Buffer.from(JSON.stringify(settled)))
  await dropUnlistedVersions(folder, settled)
  return settled
}

/** Finishes what an interrupted write or cleanup left behind. */
export async function tidyChatFileVersions(
  folder: string,
  manifest: ChatFileManifest
): Promise<ChatFileManifest> {
  if (prunedVersions(manifest).versions.length < manifest.versions.length) {
    return commitChatFileManifest(folder, manifest)
  }
  await dropUnlistedVersions(folder, manifest)
  return manifest
}

async function dropUnlistedVersions(folder: string, manifest: ChatFileManifest): Promise<void> {
  const listed = new Set(
    [...manifest.versions, ...(manifest.pending ? [manifest.pending] : [])].map(versionFileName)
  )
  const names = await readdir(folder).catch(() => [])
  await Promise.all(
    names
      .filter(
        (name) =>
          isAgentSessionAttachmentPartFile(name) || (VERSION_FILE.test(name) && !listed.has(name))
      )
      // One that won't go now goes the next time the file is opened.
      .map((name) => rm(join(folder, name), { force: true }).catch(() => {}))
  )
}

export const diskMarkOf = ({ mtimeMs, size, ino }: DiskMark): DiskMark => ({ mtimeMs, size, ino })

type DurableWrite = {
  beforeRename?: () => Promise<void>
  /** Never replaces a file, even one that turned up a moment ago: rejects with `EEXIST`. */
  onlyIfAbsent?: boolean
}

/** Trouble that passes, or says itself what it is; anything else means a disk without hard links. */
const LINK_TROUBLE = ['EEXIST', 'ENOENT', 'ENOSPC', 'EDQUOT', 'EACCES', 'EIO', 'EROFS'] as const

/** In one step or not at all: a copy could be cut short, and half a file pass for the newest one. */
async function placeWhereAbsent(part: string, path: string): Promise<void> {
  try {
    await link(part, path)
  } catch (error) {
    throw LINK_TROUBLE.some((code) => hasErrorCode(error, code))
      ? error
      : new Error(CHAT_FILE_NOT_RESTORABLE_ERROR, { cause: error })
  }
  await rm(part, { force: true }).catch(() => {})
}

/** On the disk before it takes the name, so a power cut leaves the old file or the whole new one. */
export async function writeDurably(
  folder: string,
  name: string,
  content: Buffer,
  { beforeRename, onlyIfAbsent = false }: DurableWrite = {}
): Promise<DiskMark> {
  const part = join(folder, `${AGENT_SESSION_ATTACHMENT_PART_FILE}-${randomUUID()}`)
  try {
    const file: FileHandle = await open(part, 'wx')
    let mark: DiskMark
    try {
      await file.writeFile(content)
      await file.sync()
      mark = diskMarkOf(await file.stat())
    } finally {
      await file.close()
    }
    await beforeRename?.()
    if (onlyIfAbsent) {
      await placeWhereAbsent(part, join(folder, name))
      return mark
    }
    await renameFileWithWindowsRetryAsync(part, join(folder, name))
    return mark
  } catch (error) {
    await rm(part, { force: true }).catch(() => {})
    throw error
  }
}

const sameWriter = (a: ChatFileWriter, b: ChatFileWriter): boolean =>
  a.by === b.by &&
  a.by !== 'outside' &&
  (a.by !== 'device' || b.by !== 'device' || a.deviceId === b.deviceId)

/** `version` as the file's newest; `alone` keeps the one before it listed whoever wrote it. */
export function withNewVersion(
  manifest: ChatFileManifest,
  version: KeptVersion,
  { alone = false }: { alone?: boolean } = {}
): ChatFileManifest {
  const head = manifest.versions.find(({ revision }) => revision === manifest.head)
  const since = head?.since ?? head?.at ?? 0
  const folds =
    !alone &&
    head !== undefined &&
    head.revision !== 0 &&
    sameWriter(head.by, version.by) &&
    version.at - since < SAME_SITTING_MS
  return {
    ...manifest,
    head: version.revision,
    versions: [
      ...manifest.versions
        // The same text, once kept aside, is the file now.
        .filter(({ aside, sha256 }) => !aside || sha256 !== version.sha256)
        .map((kept) =>
          folds && kept.revision === head.revision ? { ...kept, folded: true as const } : kept
        ),
      { ...version, since: folds ? since : version.at }
    ]
  }
}

/** Drops the oldest texts past the limits, never the original, the newest or one an agent last knew.
 *  Those an agent knows take up places too, so older ones make room for them. */
function prunedVersions(manifest: ChatFileManifest): ChatFileManifest {
  const told = new Set(Object.values(manifest.told))
  const newest = Math.max(...manifest.versions.map(({ revision }) => revision))
  const earlier = manifest.versions.filter(
    ({ revision }) => revision !== 0 && revision !== manifest.head
  )
  const mayGo = ({ revision }: KeptVersion): boolean => !told.has(revision) && revision !== newest
  const folded = earlier.filter((version) => version.folded)
  const shown = earlier.filter((version) => !version.folded)
  const pastLimit = (versions: KeptVersion[], limit: number): KeptVersion[] =>
    versions.filter(mayGo).slice(0, Math.max(0, versions.length - limit))
  const dropped = new Set([
    ...pastLimit(folded, FOLDED_VERSIONS_MAX),
    ...pastLimit(shown, SHOWN_VERSIONS_MAX)
  ])
  let bytes = manifest.versions.reduce(
    (total, version) => total + (dropped.has(version) || version.revision === 0 ? 0 : version.size),
    0
  )
  for (const version of [...folded, ...shown].filter(mayGo)) {
    if (bytes <= VERSIONS_BYTES_MAX) {
      break
    }
    if (!dropped.has(version)) {
      dropped.add(version)
      bytes -= version.size
    }
  }
  return { ...manifest, versions: manifest.versions.filter((kept) => !dropped.has(kept)) }
}
