// Edits of a chat's file: its path always holds the newest text, and every text it held before is
// kept beside the store, out of the folders agents are given.
import { mkdir, readdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isUtf8 } from 'node:buffer'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  AGENT_SESSION_ATTACHMENTS_DIR_NAME
} from '#shared/agent-session/agent-session-attachments'
import {
  CHAT_FILE_NO_ORIGINAL_ERROR,
  isChatFileNotRestorableError
} from '#shared/chat-files/chat-file-edit'
import type {
  ChatFileBase,
  ChatFileSaveResult,
  ChatFileVersion,
  ChatFileWriter
} from '#shared/chat-files/chat-file-edit'
import type { ChatFileAttempt } from '#shared/chat-files/chat-file-attempt'
import { runKeyedSerializedOperation } from '#shared/concurrency/keyed-serialized-operations'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { errorMessage } from '#shared/errors/error-message'
import { hasErrorCode } from '#shared/errors/errno-code'
import { isBinaryBuffer } from '#shared/file-preview/binary-buffer'
import { isAgentSessionAttachmentUploadId } from '../agent-session-attachment-references'
import {
  type ChatFileManifest,
  type DiskMark,
  commitChatFileManifest,
  type KeptVersion,
  hasChatFileHistory,
  readEditableChatFile,
  sha256,
  tidyChatFileVersions,
  versionedFileName,
  withNewVersion,
  writeDurably
} from './chat-file-manifest'
import {
  headOf,
  keepFirstText,
  keepText,
  shownVersion,
  versionOf,
  versionText
} from './chat-file-kept-text'
import { attemptEraOf, attemptRefusal, baseOfAttempt, withAttempt } from './chat-file-attempts'
import { keepAside, refuse, unchanged } from './chat-file-save-answers'
import {
  type ChatFileTarget,
  chatFileTargetOf,
  dropLeftoverParts,
  KeepsNoOriginalError,
  NOT_EDITABLE,
  readLatestChatFile,
  unwrittenChatFile
} from './chat-file-on-disk'
import { mergeChatFileText } from './chat-file-text-merge'

export const CHAT_FILE_VERSIONS_DIR_NAME = `${AGENT_SESSION_ATTACHMENTS_DIR_NAME.slice(0, -1)}-versions`

const NO_ORIGINAL = `${CHAT_FILE_NO_ORIGINAL_ERROR}, so it can’t be changed here. Send the changed file as a new one.`

const conflictWith = ({
  revision,
  by
}: KeptVersion): ChatFileSaveResult & { status: 'conflict' } => ({
  status: 'conflict',
  revision,
  by
})

export type ChatFileSave = {
  path: string
  base?: ChatFileBase
  content: Buffer
  by: ChatFileWriter
  /** The person chose their text over the newest one, which stays a version. */
  overwrite?: boolean
  /** Puts a deleted file back, and only that: never over one that is there again. */
  revive?: boolean
  attempt?: ChatFileAttempt | undefined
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

type Opened = { manifest: ChatFileManifest; disk: Buffer | null }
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
        if (await readEditableChatFile(target.folder, target.name)) {
          return true
        }
        // The file may have been edited since, so what it holds now is no original.
        if (await hasChatFileHistory(target.folder)) {
          return false
        }
        const latest = await readLatestChatFile(this.storeRoot, target)
        if (latest) {
          await keepFirstText(target, latest)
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
      const refusal = attemptRefusal(manifest, request)
      if (refusal) {
        return refusal
      }
      if (request.aside) {
        const { revision } = await keepAside(target.folder, manifest, request)
        return { status: 'saved', revision }
      }
      // Only the person's word brings a deleted file back.
      if (disk === null && !request.overwrite && !request.revive) {
        return refuse(target.folder, manifest, request, { status: 'missing' })
      }
      const head = headOf(manifest)
      if (disk !== null && sha256(request.content) === head.sha256) {
        return unchanged(target.folder, manifest, request)
      }
      if (disk === null || request.overwrite) {
        return this.publish(target, manifest, request, { alone: true, revives: disk === null })
      }
      const base = request.revive
        ? undefined
        : await baseOfAttempt(target.folder, manifest, request.base, request)
      if (base?.revision !== head.revision) {
        return this.mergeOrRefuse(target, manifest, request, base, disk)
      }
      const typed = request.base && 'signature' in request.base
      if (typed && !request.convert && (!isUtf8(disk) || isBinaryBuffer(disk))) {
        return refuse(target.folder, manifest, request, { status: 'not-utf8' })
      }
      return this.publish(target, manifest, request)
    })
  }

  /** Newest first, the file as it was sent last; none for a file that can't be edited in place. */
  async list(path: string): Promise<ChatFileVersion[]> {
    return (await this.listFor(path)).versions
  }

  /** The same, with what this reader's own saves must name. */
  listFor(
    path: string,
    by?: ChatFileWriter
  ): Promise<{ versions: ChatFileVersion[]; era?: string }> {
    return this.within(path, async (target) => {
      const opened = await this.openKept(target)
      if (!opened) {
        return { versions: [] }
      }
      const { manifest } = opened
      const versions = manifest.versions
        .filter((version) => !version.folded)
        .map((version) => shownVersion(manifest, version))
        .toSorted(
          (a, b) => Number(b.current ?? 0) - Number(a.current ?? 0) || b.revision - a.revision
        )
      return { versions, ...(by ? { era: attemptEraOf(manifest, by) } : {}) }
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
    attempt?: ChatFileAttempt | undefined
    by: ChatFileWriter
  }): Promise<ChatFileSaveResult> {
    return this.within(request.path, async (target) => {
      const { manifest, disk } = await this.open(target)
      const refusal = attemptRefusal(manifest, request)
      if (refusal) {
        return refusal
      }
      const head = headOf(manifest)
      if (disk !== null && request.base) {
        const base = await baseOfAttempt(target.folder, manifest, request.base, request)
        if (base?.revision !== head.revision) {
          return refuse(target.folder, manifest, request, conflictWith(head))
        }
      }
      const content = await versionText(target.folder, versionOf(manifest, request.revision))
      if (disk !== null && sha256(content) === head.sha256) {
        return unchanged(target.folder, manifest, request)
      }
      return this.publish(
        target,
        manifest,
        { ...request, content },
        {
          alone: true,
          revives: disk === null
        }
      )
    })
  }

  /** Records what a program changed since. */
  async observe(path: string): Promise<void> {
    await this.within(path, async (target) => {
      if (!(await unwrittenChatFile(target))) {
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
      const unwritten = await unwrittenChatFile(target)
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
      const manifest = await readEditableChatFile(target.folder, target.name)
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

  private async within<T>(path: string, run: (target: ChatFileTarget) => Promise<T>): Promise<T> {
    const target = chatFileTargetOf(this.storeRoot, this.rootDir, path)
    return runKeyedSerializedOperation(this.work, target.uploadId, () => run(target))
  }

  /** The file and its versions, after a save that stopped midway or a program's change is settled. */
  private async open(target: ChatFileTarget): Promise<Opened> {
    const opened = await this.openKept(target)
    if (!opened) {
      throw new Error(NO_ORIGINAL)
    }
    return opened
  }

  private async openKept(target: ChatFileTarget): Promise<Opened | null> {
    // Before anything is settled: with the original gone, the file and its versions stay as they are.
    let manifest = await readEditableChatFile(target.folder, target.name)
    const latest = await readLatestChatFile(this.storeRoot, target).catch((error: unknown) => {
      if (!manifest && error instanceof KeepsNoOriginalError) {
        return 'never-kept' as const
      }
      throw error
    })
    if (latest === 'never-kept') {
      return null
    }
    const disk = latest?.bytes ?? null
    if (!manifest) {
      if (disk === null && !(await hasChatFileHistory(target.folder))) {
        throw new Error('The attachment was moved or deleted.')
      }
      return null
    }
    if (manifest.name !== target.name) {
      throw new Error(NOT_EDITABLE)
    }
    if (manifest.pending) {
      const {
        pending: { attempt, ...pending },
        ...settled
      } = manifest
      // Not in the file: the person's text stays a version, since nobody was told it was saved.
      const landed = disk !== null && sha256(disk) === pending.sha256
      manifest = landed
        ? withAttempt(withNewVersion(settled, pending), { attempt, by: pending.by }, attempt?.mine)
        : { ...settled, versions: [...settled.versions, { ...pending, aside: true }] }
      manifest = await commitChatFileManifest(target.folder, manifest)
    }
    const known = manifest.era !== undefined
    manifest = { ...manifest, era: manifest.era ?? randomUUID() }
    if (disk !== null && sha256(disk) !== headOf(manifest).sha256) {
      const version = await keepText(target.folder, manifest, disk, { by: 'outside' })
      manifest = await commitChatFileManifest(target.folder, {
        ...withNewVersion(manifest, version, { alone: true }),
        disk: latest?.mark
      })
      this.changed(target, manifest)
    } else if (!known || (latest && !isDeepStrictEqual(latest.mark, manifest.disk))) {
      const mark = latest?.mark ?? manifest.disk
      manifest = await commitChatFileManifest(target.folder, { ...manifest, disk: mark })
    } else {
      manifest = await tidyChatFileVersions(target.folder, manifest)
    }
    return { manifest, disk }
  }

  private async mergeOrRefuse(
    target: ChatFileTarget,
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
      return refuse(target.folder, manifest, request, conflictWith(head))
    }
    // An editor typed in during this save goes on from its own text, so that stays a known base.
    const known = manifest.versions.find(
      (version) => version.sha256 === sha256(request.content) && !version.aside
    )
    const mine = known ?? {
      ...(await keepText(target.folder, manifest, request.content, request.by)),
      folded: true as const
    }
    const withMine = known ? manifest : { ...manifest, versions: [...manifest.versions, mine] }
    const content = Buffer.from(merged)
    if (sha256(content) === head.sha256) {
      // Nothing in it that isn't there already.
      await commitChatFileManifest(target.folder, withAttempt(withMine, request, mine.revision))
      return {
        status: 'saved',
        revision: head.revision,
        unchanged: true,
        merged: { content: merged, by: head.by }
      }
    }
    const saved = await this.publish(
      target,
      withMine,
      { ...request, content },
      {
        alone: true,
        mine: mine.revision
      }
    )
    return saved.status === 'saved' ? { ...saved, merged: { content: merged, by: head.by } } : saved
  }

  /** Keeps the new text, says it is coming, then puts it at the path in one step. */
  private async publish(
    target: ChatFileTarget,
    manifest: ChatFileManifest,
    request: Pick<ChatFileSave, 'content' | 'by' | 'sessionId' | 'attempt'>,
    options: { alone?: boolean; mine?: number; revives?: boolean } = {}
  ): Promise<ChatFileSaveResult> {
    const { content, by, sessionId, attempt } = request
    const version = await keepText(target.folder, manifest, content, by)
    const mine = options.mine ?? version.revision
    await commitChatFileManifest(target.folder, {
      ...manifest,
      pending: {
        ...version,
        ...(attempt ? { attempt: { key: attempt.key, n: attempt.n, mine } } : {})
      }
    })
    const folder = dirname(target.path)
    await mkdir(folder, { recursive: true })
    await dropLeftoverParts(folder)
    const before = headOf(manifest).sha256
    let disk: DiskMark
    try {
      disk = await writeDurably(folder, basename(target.path), content, {
        onlyIfAbsent: options.revives === true,
        beforeRename: async () => {
          const now = options.revives ? null : await readLatestChatFile(this.storeRoot, target)
          // Written or deleted since: the next open sees to that, and this save is refused.
          if (!options.revives && (now === null || sha256(now.bytes) !== before)) {
            throw new Error('Attachment changed. Close it and try again.')
          }
        }
      })
    } catch (error) {
      // A disk without links may refuse before it looks whether the name is taken.
      const isThere =
        hasErrorCode(error, 'EEXIST') ||
        (isChatFileNotRestorableError(errorMessage(error)) &&
          (await readLatestChatFile(this.storeRoot, target)) !== null)
      if (options.revives && isThere) {
        return this.alreadyThere(target, request)
      }
      throw error
    }
    const next = withAttempt(withNewVersion(manifest, version, options), request, mine)
    const settled = await commitChatFileManifest(target.folder, {
      ...next,
      disk,
      ...(sessionId ? { told: { ...next.told, [sessionId]: version.revision } } : {})
    })
    this.changed(target, settled)
    return { status: 'saved', revision: version.revision }
  }

  /** The deleted file turned up while it was being put back: whoever did that is compared with. */
  private async alreadyThere(
    target: ChatFileTarget,
    request: Pick<ChatFileSave, 'content' | 'by' | 'attempt'>
  ): Promise<ChatFileSaveResult> {
    const { manifest, disk } = await this.open(target)
    if (disk === null) {
      return refuse(target.folder, manifest, request, { status: 'missing' })
    }
    return disk.equals(request.content)
      ? unchanged(target.folder, manifest, request)
      : refuse(target.folder, manifest, request, conflictWith(headOf(manifest)))
  }

  private changed(target: ChatFileTarget, manifest: ChatFileManifest): void {
    const change = {
      path: target.path,
      uploadId: target.uploadId,
      version: shownVersion(manifest, headOf(manifest)),
      told: manifest.told
    }
    this.listeners.forEach((listener) => listener(change))
  }
}
