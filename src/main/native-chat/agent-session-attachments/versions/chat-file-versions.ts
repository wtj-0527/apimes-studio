// Edits of a chat's file: its path always holds the newest text, and every text it held before is
// kept beside the store, out of the folders agents are given.
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isUtf8 } from 'node:buffer'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  AGENT_SESSION_ATTACHMENTS_DIR_NAME
} from '../../../../shared/agent-session/agent-session-attachments'
import type {
  ChatFileBase,
  ChatFileSaveResult,
  ChatFileVersion,
  ChatFileWriter
} from '../../../../shared/chat-files/chat-file-edit'
import { runKeyedSerializedOperation } from '../../../../shared/concurrency/keyed-serialized-operations'
import { isDefinitiveAbsence } from '../../../../shared/errors/definitive-filesystem-absence'
import { isBinaryBuffer } from '../../../../shared/file-preview/binary-buffer'
import { renameFileWithWindowsRetryAsync } from '../../../../shared/file-write/windows-retry-file-operations'
import { diskSignatureOfUtf16Text } from '../../../filesystem/local-file-io/utf16-disk-signature'
import { diskSignatureOfUtf8 } from '../../../filesystem/local-file-io/utf8-disk-signature'
import { attachmentContentUploadId } from '../agent-session-attachment-content-id'
import {
  AGENT_SESSION_ATTACHMENT_PART_FILE,
  isAgentSessionAttachmentPartFile,
  parseAgentSessionAttachmentStorePath
} from '../agent-session-attachment-references'
import {
  type ChatFileManifest,
  type KeptVersion,
  prunedVersions,
  readChatFileManifest,
  versionedFileName,
  versionFileName,
  withNewVersion,
  writeChatFileManifest,
  writeDurably
} from './chat-file-manifest'
import { mergeChatFileText } from './chat-file-text-merge'

export const CHAT_FILE_VERSIONS_DIR_NAME = `${AGENT_SESSION_ATTACHMENTS_DIR_NAME.slice(0, -1)}-versions`

const NOT_EDITABLE = 'This chat file can’t be edited'

export type ChatFileSave = {
  path: string
  base?: ChatFileBase
  content: Buffer
  by: ChatFileWriter
  /** The person chose their text over the newest one, which stays a version. */
  overwrite?: boolean
  /** Keeps the text as a version only; the chat's file stays as it is. */
  aside?: boolean
  /** Replaces a file that isn't text in UTF-8, which the person agreed to. */
  convert?: boolean
  /** The chat whose agent wrote it, which needn't hear of it. */
  sessionId?: string
}

export type ChatFileChange = {
  path: string
  uploadId: string
  version: ChatFileVersion
  /** The version each chat's agent last heard of. */
  told: Readonly<Record<string, number>>
}

type Target = { path: string; uploadId: string; name: string; folder: string }
type Opened = { manifest: ChatFileManifest; disk: Buffer | null }

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

export class ChatFileVersions {
  readonly rootDir: string
  private readonly work = new Map<string, Promise<void>>()
  private readonly listeners = new Set<(change: ChatFileChange) => void>()

  constructor(private readonly storeRoot: string) {
    this.rootDir = join(dirname(storeRoot), CHAT_FILE_VERSIONS_DIR_NAME)
  }

  onChanged(listener: (change: ChatFileChange) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  save(request: ChatFileSave): Promise<ChatFileSaveResult> {
    return this.within(request.path, async (target) => {
      if (request.content.length > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        throw new Error('file_too_large')
      }
      const { manifest, disk } = await this.open(target)
      if (request.aside) {
        const { revision } = await this.keepAside(target, manifest, request)
        return { status: 'saved', revision }
      }
      // Only the person's word brings a deleted file back.
      if (disk === null && !request.overwrite) {
        return { status: 'missing' }
      }
      const head = headOf(manifest)
      if (disk !== null && sha256(request.content) === head.sha256) {
        return { status: 'saved', revision: head.revision, unchanged: true }
      }
      if (disk === null || request.overwrite) {
        return this.publish(target, manifest, request, { alone: true })
      }
      const base = await this.baseOf(target, manifest, request.base)
      if (base?.revision !== head.revision) {
        return this.mergeOrRefuse(target, manifest, request, base, disk)
      }
      const typed = request.base && 'signature' in request.base
      if (typed && !request.convert && (!isUtf8(disk) || isBinaryBuffer(disk))) {
        return { status: 'not-utf8' }
      }
      return this.publish(target, manifest, request)
    })
  }

  /** Newest first, the file as it was sent last. */
  list(path: string): Promise<ChatFileVersion[]> {
    return this.within(path, async (target) => {
      const { manifest } = await this.open(target)
      return manifest.versions
        .filter((version) => !version.folded)
        .map((version) => shownVersion(manifest, version))
        .toSorted(
          (a, b) => Number(b.current ?? 0) - Number(a.current ?? 0) || b.revision - a.revision
        )
    })
  }

  read(path: string, revision: number): Promise<Buffer> {
    return this.within(path, async (target) => {
      const { manifest } = await this.open(target)
      return this.contentOf(target, versionOf(manifest, revision))
    })
  }

  restore(request: {
    path: string
    revision: number
    base?: ChatFileBase
    by: ChatFileWriter
  }): Promise<ChatFileSaveResult> {
    return this.within(request.path, async (target) => {
      const { manifest, disk } = await this.open(target)
      const head = headOf(manifest)
      if (disk !== null && request.base) {
        const base = await this.baseOf(target, manifest, request.base)
        if (base?.revision !== head.revision) {
          return { status: 'conflict', revision: head.revision, by: head.by }
        }
      }
      const content = await this.contentOf(target, versionOf(manifest, request.revision))
      if (disk !== null && sha256(content) === head.sha256) {
        return { status: 'saved', revision: head.revision, unchanged: true }
      }
      return this.publish(target, manifest, { ...request, content }, { alone: true })
    })
  }

  /** Records what a file holds before anyone can change it, or what a program changed since. */
  async observe(path: string): Promise<void> {
    await this.within(path, async (target) => {
      await this.open(target)
    })
  }

  /** The edits a chat's agent hasn't been told of, with the text it last knew. */
  untold(
    path: string,
    sessionId: string
  ): Promise<{ version: ChatFileVersion; before: Buffer; now: Buffer } | null> {
    return this.within(path, async (target) => {
      const { manifest, disk } = await this.open(target)
      const head = headOf(manifest)
      const known =
        manifest.versions.find(({ revision }) => revision === manifest.told[sessionId]) ??
        manifest.versions[0]!
      if (disk === null || known.sha256 === head.sha256) {
        return null
      }
      return {
        version: shownVersion(manifest, head),
        before: await this.contentOf(target, known),
        now: disk
      }
    })
  }

  /** Records which version the agent knows; answers the one it knew, to take a lost turn back. */
  tell(path: string, sessionId: string, revision: number | null): Promise<number | null> {
    return this.within(path, async (target) => {
      const { manifest } = await this.open(target)
      const before = manifest.told[sessionId] ?? null
      const { [sessionId]: _, ...told } = manifest.told
      await writeChatFileManifest(target.folder, {
        ...manifest,
        told: revision === null ? told : { ...told, [sessionId]: revision }
      })
      return before
    })
  }

  /** The paths of a chat's uploads that have versions. */
  async edited(uploadIds: readonly string[]): Promise<string[]> {
    if (uploadIds.length === 0) {
      return []
    }
    const kept = new Set(await readdir(this.rootDir).catch(() => []))
    const found = await Promise.all(
      uploadIds
        .filter((uploadId) => kept.has(uploadId))
        .map(async (uploadId) => {
          const name = await versionedFileName(join(this.rootDir, uploadId))
          return name ? [join(this.storeRoot, uploadId, name)] : []
        })
    )
    return found.flat()
  }

  /** The upload is gone for good, and so are its versions. */
  async forget(uploadId: string): Promise<void> {
    await runKeyedSerializedOperation(this.work, uploadId, () =>
      rm(join(this.rootDir, uploadId), { recursive: true, force: true }).catch(() => {})
    )
  }

  private async within<T>(path: string, run: (target: Target) => Promise<T>): Promise<T> {
    const target = this.targetOf(path)
    return runKeyedSerializedOperation(this.work, target.uploadId, () => run(target))
  }

  private targetOf(path: string): Target {
    const stored = path.split(/[\\/]/).includes('..')
      ? null
      : parseAgentSessionAttachmentStorePath(this.storeRoot, path)
    if (!stored) {
      throw new Error(NOT_EDITABLE)
    }
    return { path, ...stored, folder: join(this.rootDir, stored.uploadId) }
  }

  /** What the file holds now, or null once it is gone; throws for one that isn't the chat's own. */
  private async readLatest(target: Target): Promise<Buffer | null> {
    let stats: Awaited<ReturnType<typeof lstat>>
    try {
      stats = await lstat(target.path)
    } catch (error) {
      if (isDefinitiveAbsence(error)) {
        return null
      }
      throw error
    }
    const [root, file] = await Promise.all([realpath(this.storeRoot), realpath(target.path)])
    if (!stats.isFile() || !parseAgentSessionAttachmentStorePath(root, file)) {
      throw new Error(NOT_EDITABLE)
    }
    if (stats.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
      throw new Error('file_too_large')
    }
    const bytes = await readFile(target.path)
    const at = stats.mtimeMs
    // Several messages can hold one picture or page stored under its own content.
    const day = 24 * 60 * 60 * 1000
    if (
      attachmentContentUploadId(bytes, true) === target.uploadId ||
      [at - day, at, at + day].some(
        (time) => attachmentContentUploadId(bytes, false, time) === target.uploadId
      )
    ) {
      throw new Error(NOT_EDITABLE)
    }
    return bytes
  }

  /** The file and its versions, after a save that stopped midway or a program's change is settled. */
  private async open(target: Target): Promise<Opened> {
    const disk = await this.readLatest(target)
    let manifest = await readChatFileManifest(target.folder, target.name)
    if (!manifest) {
      if (disk === null) {
        throw new Error('The attachment was moved or deleted.')
      }
      manifest = await this.begin(target, disk)
      return { manifest, disk }
    }
    if (manifest.name !== target.name) {
      throw new Error(NOT_EDITABLE)
    }
    if (manifest.pending) {
      const { pending, ...settled } = manifest
      // Not in the file: the person's text stays a version, since nobody was told it was saved.
      const landed = disk !== null && sha256(disk) === pending.sha256
      manifest = landed
        ? withNewVersion(settled, pending)
        : { ...settled, versions: [...settled.versions, { ...pending, aside: true }] }
      await writeChatFileManifest(target.folder, manifest)
    }
    if (disk !== null && sha256(disk) !== headOf(manifest).sha256) {
      const version = await this.keep(target, manifest, disk, { by: 'outside' })
      manifest = withNewVersion(manifest, version, { alone: true })
      await writeChatFileManifest(target.folder, manifest)
      this.changed(target, manifest)
    }
    return { manifest, disk }
  }

  private async begin(target: Target, disk: Buffer): Promise<ChatFileManifest> {
    const original: KeptVersion = {
      revision: 0,
      sha256: sha256(disk),
      size: disk.length,
      at: Math.round((await lstat(target.path)).mtimeMs),
      by: { by: 'sent' }
    }
    await mkdir(target.folder, { recursive: true })
    const file = join(target.folder, versionFileName(original))
    // A clone costs no space where the disk can share it.
    const part = join(target.folder, `${AGENT_SESSION_ATTACHMENT_PART_FILE}-${randomUUID()}`)
    await copyFile(target.path, part, constants.COPYFILE_FICLONE)
    if (sha256(await readFile(part)) !== original.sha256) {
      await rm(part, { force: true })
      throw new Error('Attachment changed. Close it and try again.')
    }
    await renameFileWithWindowsRetryAsync(part, file)
    const manifest: ChatFileManifest = {
      v: 1,
      name: target.name,
      head: 0,
      versions: [original],
      told: {}
    }
    await writeChatFileManifest(target.folder, manifest)
    return manifest
  }

  private async keep(
    target: Target,
    manifest: ChatFileManifest,
    content: Buffer,
    by: ChatFileWriter
  ): Promise<KeptVersion> {
    const version: KeptVersion = {
      revision: Math.max(...manifest.versions.map(({ revision }) => revision)) + 1,
      sha256: sha256(content),
      size: content.length,
      at: Date.now(),
      by
    }
    await writeDurably(target.folder, versionFileName(version), content)
    return version
  }

  private async keepAside(
    target: Target,
    manifest: ChatFileManifest,
    { content, by }: ChatFileSave
  ): Promise<KeptVersion> {
    const digest = sha256(content)
    const held = manifest.versions.find((version) => version.sha256 === digest && !version.folded)
    if (held) {
      return held
    }
    const version = { ...(await this.keep(target, manifest, content, by)), aside: true as const }
    await writeChatFileManifest(target.folder, {
      ...manifest,
      versions: [...manifest.versions, version]
    })
    return version
  }

  private async contentOf(target: Target, version: KeptVersion): Promise<Buffer> {
    const bytes = await readFile(join(target.folder, versionFileName(version)))
    if (sha256(bytes) !== version.sha256) {
      throw new Error('This version is damaged.')
    }
    return bytes
  }

  private async baseOf(
    target: Target,
    manifest: ChatFileManifest,
    base: ChatFileBase | undefined
  ): Promise<KeptVersion | undefined> {
    const head = headOf(manifest)
    const newestFirst = [head, ...manifest.versions.toReversed()]
    if (!base) {
      return undefined
    }
    if ('revision' in base) {
      return newestFirst.find(({ revision }) => revision === base.revision)
    }
    if ('sha256' in base) {
      return newestFirst.find((version) => version.sha256 === base.sha256)
    }
    for (const version of newestFirst) {
      const bytes = await this.contentOf(target, version).catch(() => null)
      if (
        bytes &&
        ((await diskSignatureOfUtf16Text(bytes)) ?? (await diskSignatureOfUtf8(bytes))) ===
          base.signature
      ) {
        return version
      }
    }
    return undefined
  }

  private async mergeOrRefuse(
    target: Target,
    manifest: ChatFileManifest,
    request: ChatFileSave,
    base: KeptVersion | undefined,
    disk: Buffer
  ): Promise<ChatFileSaveResult> {
    const head = headOf(manifest)
    const old = base ? await this.contentOf(target, base).catch(() => null) : null
    const isText = [old, disk, request.content].every(
      (bytes) => bytes !== null && isUtf8(bytes) && !isBinaryBuffer(bytes)
    )
    const merged =
      old && isText
        ? mergeChatFileText(old.toString(), disk.toString(), request.content.toString())
        : null
    if (merged === null) {
      return { status: 'conflict', revision: head.revision, by: head.by }
    }
    // An editor typed in during this save goes on from its own text, so that stays a known base.
    const mine = {
      ...(await this.keep(target, manifest, request.content, request.by)),
      folded: true as const
    }
    const saved = await this.publish(
      target,
      { ...manifest, versions: [...manifest.versions, mine] },
      { ...request, content: Buffer.from(merged) },
      { alone: true }
    )
    return { ...saved, merged: { content: merged, by: head.by } }
  }

  /** Keeps the new text, says it is coming, then puts it at the path in one step. */
  private async publish(
    target: Target,
    manifest: ChatFileManifest,
    { content, by, sessionId }: Pick<ChatFileSave, 'content' | 'by' | 'sessionId'>,
    options: { alone?: boolean } = {}
  ): Promise<Extract<ChatFileSaveResult, { status: 'saved' }>> {
    const version = await this.keep(target, manifest, content, by)
    await writeChatFileManifest(target.folder, { ...manifest, pending: version })
    const folder = dirname(target.path)
    await mkdir(folder, { recursive: true })
    await this.dropLeftoverParts(folder)
    const before = headOf(manifest).sha256
    await writeDurably(folder, basename(target.path), content, async () => {
      const now = await this.readLatest(target)
      // A program wrote it since: the next open keeps its text, and this save is refused.
      if (now !== null && sha256(now) !== before) {
        throw new Error('Attachment changed. Close it and try again.')
      }
    })
    const next = withNewVersion(manifest, version, options)
    const settled = prunedVersions(
      sessionId ? { ...next, told: { ...next.told, [sessionId]: version.revision } } : next
    )
    await writeChatFileManifest(target.folder, settled.manifest)
    await Promise.all(
      settled.dropped.map((dropped) =>
        rm(join(target.folder, versionFileName(dropped)), { force: true }).catch(() => {})
      )
    )
    this.changed(target, settled.manifest)
    return { status: 'saved', revision: version.revision }
  }

  private async dropLeftoverParts(folder: string): Promise<void> {
    const names = await readdir(folder)
    await Promise.all(
      names
        .filter(isAgentSessionAttachmentPartFile)
        .map((name) => rm(join(folder, name), { force: true }).catch(() => {}))
    )
  }

  private changed(target: Target, manifest: ChatFileManifest): void {
    const change = {
      path: target.path,
      uploadId: target.uploadId,
      version: shownVersion(manifest, headOf(manifest)),
      told: manifest.told
    }
    this.listeners.forEach((listener) => listener(change))
  }
}

function headOf(manifest: ChatFileManifest): KeptVersion {
  return versionOf(manifest, manifest.head)
}

function versionOf(manifest: ChatFileManifest, revision: number): KeptVersion {
  const version = manifest.versions.find((kept) => kept.revision === revision)
  if (!version) {
    throw new Error('This version is no longer kept.')
  }
  return version
}

function shownVersion(manifest: ChatFileManifest, version: KeptVersion): ChatFileVersion {
  return {
    revision: version.revision,
    at: version.at,
    size: version.size,
    by: version.by,
    ...(version.revision === manifest.head ? { current: true as const } : {}),
    ...(version.revision === 0 ? { original: true as const } : {})
  }
}
