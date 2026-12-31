import { randomUUID } from 'node:crypto'
import { open, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { isDefinitiveAbsence } from '../../../../shared/errors/definitive-filesystem-absence'
import { renameFileWithWindowsRetryAsync } from '../../../../shared/file-write/windows-retry-file-operations'
import {
  parseChatFileWriter,
  type ChatFileWriter
} from '../../../../shared/chat-files/chat-file-edit'
import { AGENT_SESSION_ATTACHMENT_PART_FILE } from '../agent-session-attachment-references'

const MANIFEST = 'manifest.json'
const SHOWN_VERSIONS_MAX = 10
// Texts between two shown versions, kept a while so an edit started from one can still be merged.
const FOLDED_VERSIONS_MAX = 20
const VERSIONS_BYTES_MAX = 200 * 1024 * 1024
const SAME_SITTING_MS = 10 * 60 * 1000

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

export type ChatFileManifest = {
  v: 1
  name: string
  /** The version the chat's file holds. */
  head: number
  versions: KeptVersion[]
  /** The version each chat's agent last heard of. */
  told: Record<string, number>
  /** Being put in the chat's file; a stop before it is settled leaves it here. */
  pending?: KeptVersion | undefined
}

const writerSchema = z.unknown().transform((value, ctx): ChatFileWriter => {
  const by = parseChatFileWriter(value)
  if (!by) {
    ctx.addIssue({ code: 'custom', message: 'Unknown writer' })
    return z.NEVER
  }
  return by
})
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
      pending: version.optional()
    })
    .refine(({ head, versions }) => versions.some(({ revision }) => revision === head))
})

export const versionFileName = ({ revision, sha256 }: KeptVersion): string =>
  `${revision}-${sha256}`

/** Null when the file was never edited; a damaged or missing list is rebuilt from the kept texts. */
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
  if (text !== null) {
    await rename(join(folder, MANIFEST), join(folder, `${MANIFEST}.damaged-${Date.now()}`))
  }
  const newest = versions.at(-1)
  if (!newest) {
    return null
  }
  const rebuilt: ChatFileManifest = { v: 1, name, head: newest.revision, versions, told: {} }
  await writeChatFileManifest(folder, rebuilt)
  return rebuilt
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
      const [, revision, sha256] = /^(\d+)-([0-9a-f]{64})$/.exec(entry) ?? []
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

export function writeChatFileManifest(folder: string, manifest: ChatFileManifest): Promise<void> {
  return writeDurably(folder, MANIFEST, Buffer.from(JSON.stringify(manifest)))
}

/** On the disk before it takes the name, so a power cut leaves the old file or the whole new one. */
export async function writeDurably(
  folder: string,
  name: string,
  content: Buffer,
  beforeRename?: () => Promise<void>
): Promise<void> {
  const part = join(folder, `${AGENT_SESSION_ATTACHMENT_PART_FILE}-${randomUUID()}`)
  try {
    const file = await open(part, 'wx')
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    await beforeRename?.()
    await renameFileWithWindowsRetryAsync(part, join(folder, name))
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

/** Drops the oldest texts past the limits, never the original, the newest or one an agent last knew. */
export function prunedVersions(manifest: ChatFileManifest): {
  manifest: ChatFileManifest
  dropped: KeptVersion[]
} {
  const told = new Set(Object.values(manifest.told))
  const droppable = manifest.versions.filter(
    ({ revision }) => revision !== 0 && revision !== manifest.head && !told.has(revision)
  )
  const folded = droppable.filter((version) => version.folded)
  const shown = droppable.filter((version) => !version.folded)
  const dropped = new Set([
    ...folded.slice(0, Math.max(0, folded.length - FOLDED_VERSIONS_MAX)),
    ...shown.slice(0, Math.max(0, shown.length - SHOWN_VERSIONS_MAX))
  ])
  let bytes = manifest.versions.reduce(
    (total, version) => total + (dropped.has(version) || version.revision === 0 ? 0 : version.size),
    0
  )
  for (const version of [...folded, ...shown]) {
    if (bytes <= VERSIONS_BYTES_MAX) {
      break
    }
    if (!dropped.has(version)) {
      dropped.add(version)
      bytes -= version.size
    }
  }
  return {
    manifest: { ...manifest, versions: manifest.versions.filter((kept) => !dropped.has(kept)) },
    dropped: [...dropped]
  }
}
