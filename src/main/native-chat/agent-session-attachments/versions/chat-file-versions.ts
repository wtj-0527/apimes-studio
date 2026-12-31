// Edits of a chat's file: its path always holds the newest text, and every text it held before is
// kept beside the store, out of the folders agents are given.
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, open, readFile, readdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isUtf8 } from 'node:buffer'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  AGENT_SESSION_ATTACHMENTS_DIR_NAME
} from '#shared/agent-session/agent-session-attachments'
import type {
  ChatFileBase,
  ChatFileSaveResult,
  ChatFileVersion,
  ChatFileWriter
} from '#shared/chat-files/chat-file-edit'
import { runKeyedSerializedOperation } from '#shared/concurrency/keyed-serialized-operations'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { isBinaryBuffer } from '#shared/file-preview/binary-buffer'
import { renameFileWithWindowsRetryAsync } from '#shared/file-write/windows-retry-file-operations'
import { realAttachmentFile } from '../agent-session-attachment-real-file'
import { attachmentContentUploadId } from '../agent-session-attachment-content-id'
import {
  AGENT_SESSION_ATTACHMENT_PART_FILE,
  isAgentSessionAttachmentPartFile,
  isAgentSessionAttachmentUploadId,
  parseAgentSessionAttachmentStorePath
} from '../agent-session-attachment-references'
import {
  type ChatFileManifest,
  commitChatFileManifest,
  type DiskMark,
  diskMarkOf,
  type KeptVersion,
  readChatFileManifest,
  tidyChatFileVersions,
  versionedFileName,
  versionFileName,
  withNewVersion,
  writeDurably
} from './chat-file-manifest'
import {
  baseVersionOf,
  headOf,
  keepText,
  sha256,
  shownVersion,
  versionOf,
  versionText
} from './chat-file-kept-text'
import { mergeChatFileText } from './chat-file-text-merge'

export const CHAT_FILE_VERSIONS_DIR_NAME = `${AGENT_SESSION_ATTACHMENTS_DIR_NAME.slice(0, -1)}-versions`

const NOT_EDITABLE = 'This chat file can’t be edited'
const NO_ORIGINAL =
  'This chat has no safe copy of the file as it was sent, so it can’t be changed here. Send the changed file as a new one.'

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
type Latest = { bytes: Buffer; mark: DiskMark }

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

  /** Keeps and checks a new file as it is, before anyone is given its path. False when it can't be:
   *  the file still goes out, and is then only ever edited as a copy. */
  async keepOriginal(path: string): Promise<boolean> {
    try {
      return await this.within(path, async (target) => {
        if (await readChatFileManifest(target.folder, target.name)) {
          return true
        }
        const latest = await this.readLatest(target)
        if (latest) {
          await this.begin(target, latest)
        }
        return latest !== null
      })
    } catch (error) {
      console.warn('[chat-files] could not keep a file as it was sent', error)
      return false
    }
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
      const base = await baseVersionOf(target.folder, manifest, request.base)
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

  /** Newest first, the file as it was sent last; none for a file that can't be edited in place. */
  list(path: string): Promise<ChatFileVersion[]> {
    return this.within(path, async (target) => {
      const opened = await this.openKept(target)
      if (!opened) {
        return []
      }
      const { manifest } = opened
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
      return versionText(target.folder, versionOf(manifest, revision))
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
        const base = await baseVersionOf(target.folder, manifest, request.base)
        if (base?.revision !== head.revision) {
          return { status: 'conflict', revision: head.revision, by: head.by }
        }
      }
      const content = await versionText(target.folder, versionOf(manifest, request.revision))
      if (disk !== null && sha256(content) === head.sha256) {
        return { status: 'saved', revision: head.revision, unchanged: true }
      }
      return this.publish(target, manifest, { ...request, content }, { alone: true })
    })
  }

  /** Records what a program changed since. */
  async observe(path: string): Promise<void> {
    await this.within(path, async (target) => {
      if (!(await this.unwritten(target))) {
        await this.openKept(target)
      }
    })
  }

  /** The edits a chat's agent hasn't been told of, with the text it last knew. */
  untold(
    path: string,
    sessionId: string
  ): Promise<{ version: ChatFileVersion; before: Buffer; now: Buffer } | null> {
    return this.within(path, async (target) => {
      const known = (manifest: ChatFileManifest): KeptVersion =>
        manifest.versions.find(({ revision }) => revision === manifest.told[sessionId]) ??
        manifest.versions[0]!
      const same = (manifest: ChatFileManifest): boolean =>
        known(manifest).sha256 === headOf(manifest).sha256
      const unwritten = await this.unwritten(target)
      if (unwritten && same(unwritten)) {
        return null
      }
      const opened = await this.openKept(target)
      if (!opened || opened.disk === null || same(opened.manifest)) {
        return null
      }
      const { manifest, disk } = opened
      const head = headOf(manifest)
      return {
        version: shownVersion(manifest, head),
        before: await versionText(target.folder, known(manifest)),
        now: disk
      }
    })
  }

  /** Records which version the agent knows; answers the one it knew, to take a lost turn back.
   *  `onlyIf`: changes nothing once the agent was told of another. */
  tell(
    path: string,
    sessionId: string,
    revision: number | null,
    onlyIf?: number
  ): Promise<number | null> {
    return this.within(path, async (target) => {
      const manifest = await readChatFileManifest(target.folder, target.name)
      const before = manifest?.told[sessionId] ?? null
      if (!manifest || (onlyIf !== undefined && before !== onlyIf)) {
        return before
      }
      const { [sessionId]: _, ...told } = manifest.told
      await commitChatFileManifest(target.folder, {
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

  /** The upload is gone for good, and so are its versions; rejects while they can't be removed. */
  async forget(uploadId: string): Promise<void> {
    await runKeyedSerializedOperation(this.work, uploadId, () =>
      rm(join(this.rootDir, uploadId), { recursive: true, force: true })
    )
  }

  /** Every upload that has versions, whether or not its file is still there. */
  async uploadIds(): Promise<string[]> {
    return (
      await readdir(this.rootDir).catch((error: unknown) => {
        if (isDefinitiveAbsence(error)) {
          return []
        }
        throw error
      })
    ).filter(isAgentSessionAttachmentUploadId)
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
  private async readLatest(target: Target): Promise<Latest | null> {
    let stats: Awaited<ReturnType<typeof lstat>>
    try {
      stats = await lstat(target.path)
    } catch (error) {
      if (isDefinitiveAbsence(error)) {
        return null
      }
      throw error
    }
    if (!stats.isFile() || !(await realAttachmentFile(this.storeRoot, target.path))) {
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
    // Taken before the read, so a write during it is read again.
    return { bytes, mark: diskMarkOf(stats) }
  }

  /** The file and its versions, after a save that stopped midway or a program's change is settled. */
  private async open(target: Target): Promise<Opened> {
    const opened = await this.openKept(target)
    if (!opened) {
      throw new Error(NO_ORIGINAL)
    }
    return opened
  }

  /** The list of a file nobody has written since it was last read; null when it must be read. */
  private async unwritten(target: Target): Promise<ChatFileManifest | null> {
    const manifest = await readChatFileManifest(target.folder, target.name)
    if (!manifest?.disk || manifest.pending) {
      return null
    }
    const now = await lstat(target.path).catch(() => null)
    return now && isDeepStrictEqual(diskMarkOf(now), manifest.disk) ? manifest : null
  }

  private async openKept(target: Target): Promise<Opened | null> {
    const latest = await this.readLatest(target)
    const disk = latest?.bytes ?? null
    let manifest = await readChatFileManifest(target.folder, target.name)
    if (!manifest) {
      if (disk === null) {
        throw new Error('The attachment was moved or deleted.')
      }
      return null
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
      manifest = await commitChatFileManifest(target.folder, manifest)
    }
    if (disk !== null && sha256(disk) !== headOf(manifest).sha256) {
      const version = await keepText(target.folder, manifest, disk, { by: 'outside' })
      manifest = await commitChatFileManifest(target.folder, {
        ...withNewVersion(manifest, version, { alone: true }),
        disk: latest?.mark
      })
      this.changed(target, manifest)
    } else if (latest && !isDeepStrictEqual(latest.mark, manifest.disk)) {
      manifest = await commitChatFileManifest(target.folder, { ...manifest, disk: latest.mark })
    } else {
      manifest = await tidyChatFileVersions(target.folder, manifest)
    }
    return { manifest, disk }
  }

  private async begin(target: Target, { bytes: disk, mark }: Latest): Promise<void> {
    const original: KeptVersion = {
      revision: 0,
      sha256: sha256(disk),
      size: disk.length,
      at: Math.round(mark.mtimeMs),
      by: { by: 'sent' }
    }
    await mkdir(target.folder, { recursive: true })
    const file = join(target.folder, versionFileName(original))
    // A clone costs no space where the disk can share it.
    const part = join(target.folder, `${AGENT_SESSION_ATTACHMENT_PART_FILE}-${randomUUID()}`)
    try {
      await copyFile(target.path, part, constants.COPYFILE_FICLONE)
      const kept = await open(part, 'r+')
      try {
        await kept.sync()
        if (sha256(await kept.readFile()) !== original.sha256) {
          throw new Error('Attachment changed. Close it and try again.')
        }
      } finally {
        await kept.close()
      }
      await renameFileWithWindowsRetryAsync(part, file)
      await commitChatFileManifest(target.folder, {
        v: 1,
        name: target.name,
        head: 0,
        versions: [original],
        told: {},
        disk: mark
      })
    } catch (error) {
      await rm(target.folder, { recursive: true, force: true }).catch(() => {})
      throw error
    }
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
    const version = {
      ...(await keepText(target.folder, manifest, content, by)),
      aside: true as const
    }
    await commitChatFileManifest(target.folder, {
      ...manifest,
      versions: [...manifest.versions, version]
    })
    return version
  }

  private async mergeOrRefuse(
    target: Target,
    manifest: ChatFileManifest,
    request: ChatFileSave,
    base: KeptVersion | undefined,
    disk: Buffer
  ): Promise<ChatFileSaveResult> {
    const head = headOf(manifest)
    const old = base ? await versionText(target.folder, base).catch(() => null) : null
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
    const known = manifest.versions.some(
      (version) => version.sha256 === sha256(request.content) && !version.aside
    )
    const withMine = known
      ? manifest
      : {
          ...manifest,
          versions: [
            ...manifest.versions,
            {
              ...(await keepText(target.folder, manifest, request.content, request.by)),
              folded: true as const
            }
          ]
        }
    const content = Buffer.from(merged)
    if (sha256(content) === head.sha256) {
      // A save sent again because its answer was lost.
      await commitChatFileManifest(target.folder, withMine)
      return {
        status: 'saved',
        revision: head.revision,
        unchanged: true,
        merged: { content: merged, by: head.by }
      }
    }
    const saved = await this.publish(target, withMine, { ...request, content }, { alone: true })
    return { ...saved, merged: { content: merged, by: head.by } }
  }

  /** Keeps the new text, says it is coming, then puts it at the path in one step. */
  private async publish(
    target: Target,
    manifest: ChatFileManifest,
    { content, by, sessionId }: Pick<ChatFileSave, 'content' | 'by' | 'sessionId'>,
    options: { alone?: boolean } = {}
  ): Promise<Extract<ChatFileSaveResult, { status: 'saved' }>> {
    const version = await keepText(target.folder, manifest, content, by)
    await commitChatFileManifest(target.folder, { ...manifest, pending: version })
    const folder = dirname(target.path)
    await mkdir(folder, { recursive: true })
    await this.dropLeftoverParts(folder)
    const before = headOf(manifest).sha256
    const disk = await writeDurably(folder, basename(target.path), content, async () => {
      const now = await this.readLatest(target)
      // A program wrote it since: the next open keeps its text, and this save is refused.
      if (now !== null && sha256(now.bytes) !== before) {
        throw new Error('Attachment changed. Close it and try again.')
      }
    })
    const next = withNewVersion(manifest, version, options)
    const settled = await commitChatFileManifest(target.folder, {
      ...next,
      disk,
      ...(sessionId ? { told: { ...next.told, [sessionId]: version.revision } } : {})
    })
    this.changed(target, settled)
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
