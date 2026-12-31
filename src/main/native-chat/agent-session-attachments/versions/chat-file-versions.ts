// Edits of a chat's file: its path always holds the newest text, and every text it held before is
// kept beside the store, out of the folders agents are given.
import { mkdir, readdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isUtf8 } from 'node:buffer'
import {
  AGENT_SESSION_ATTACHMENT_MAX_BYTES,
  AGENT_SESSION_ATTACHMENTS_DIR_NAME
} from '#shared/agent-session/agent-session-attachments'
import { CHAT_FILE_NO_ORIGINAL_ERROR } from '#shared/chat-files/chat-file-edit'
import type {
  ChatFileBase,
  ChatFileSaveResult,
  ChatFileVersion,
  ChatFileWriter
} from '#shared/chat-files/chat-file-edit'
import type { ChatFileAttempt } from '#shared/chat-files/chat-file-attempt'
import { runKeyedSerializedOperation } from '#shared/concurrency/keyed-serialized-operations'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { isBinaryBuffer } from '#shared/file-preview/binary-buffer'
import { isAgentSessionAttachmentUploadId } from '../agent-session-attachment-references'
import {
  type ChatFileManifest,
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
import { baseOfAttempt, supersededBy, withAttempt } from './chat-file-attempts'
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
      const { attempt } = request
      const seen = supersededBy(manifest, attempt)
      if (seen !== null) {
        return { status: 'superseded', seen }
      }
      if (request.aside) {
        const { revision } = await this.keepAside(target, manifest, request)
        return { status: 'saved', revision }
      }
      // Only the person's word brings a deleted file back.
      if (disk === null && !request.overwrite && !request.revive) {
        return this.refuse(target, manifest, attempt, { status: 'missing' })
      }
      const head = headOf(manifest)
      if (disk !== null && sha256(request.content) === head.sha256) {
        return this.unchanged(target, manifest, attempt)
      }
      if (disk === null || request.overwrite) {
        return this.publish(target, manifest, request, { alone: true })
      }
      const base = request.revive
        ? undefined
        : await baseOfAttempt(target.folder, manifest, request.base, attempt)
      if (base?.revision !== head.revision) {
        return this.mergeOrRefuse(target, manifest, request, base, disk)
      }
      const typed = request.base && 'signature' in request.base
      if (typed && !request.convert && (!isUtf8(disk) || isBinaryBuffer(disk))) {
        return this.refuse(target, manifest, attempt, { status: 'not-utf8' })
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
    attempt?: ChatFileAttempt | undefined
    by: ChatFileWriter
  }): Promise<ChatFileSaveResult> {
    return this.within(request.path, async (target) => {
      const { manifest, disk } = await this.open(target)
      const { attempt } = request
      const seen = supersededBy(manifest, attempt)
      if (seen !== null) {
        return { status: 'superseded', seen }
      }
      const head = headOf(manifest)
      if (disk !== null && request.base) {
        const base = await baseOfAttempt(target.folder, manifest, request.base, attempt)
        if (base?.revision !== head.revision) {
          return this.refuse(target, manifest, attempt, conflictWith(head))
        }
      }
      const content = await versionText(target.folder, versionOf(manifest, request.revision))
      if (disk !== null && sha256(content) === head.sha256) {
        return this.unchanged(target, manifest, attempt)
      }
      return this.publish(target, manifest, { ...request, content }, { alone: true })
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
        ? withAttempt(
            withNewVersion(settled, pending),
            attempt,
            attempt && { mine: attempt.mine, at: pending.revision }
          )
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

  private async keepAside(
    target: ChatFileTarget,
    manifest: ChatFileManifest,
    { content, by, attempt }: ChatFileSave
  ): Promise<KeptVersion> {
    const digest = sha256(content)
    const held = manifest.versions.find((version) => version.sha256 === digest && !version.folded)
    if (held) {
      if (attempt) {
        await commitChatFileManifest(target.folder, withAttempt(manifest, attempt))
      }
      return held
    }
    const version = {
      ...(await keepText(target.folder, manifest, content, by)),
      aside: true as const
    }
    await commitChatFileManifest(target.folder, {
      ...withAttempt(manifest, attempt),
      versions: [...manifest.versions, version]
    })
    return version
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
      return this.refuse(target, manifest, request.attempt, conflictWith(head))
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
      await commitChatFileManifest(
        target.folder,
        withAttempt(withMine, request.attempt, { mine: mine.revision, at: head.revision })
      )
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
    return { ...saved, merged: { content: merged, by: head.by } }
  }

  /** Notes the attempt before it is answered, so an older one still on its way changes nothing. */
  private async refuse(
    target: ChatFileTarget,
    manifest: ChatFileManifest,
    attempt: ChatFileAttempt | undefined,
    refusal: Exclude<ChatFileSaveResult, { status: 'saved' }>
  ): Promise<ChatFileSaveResult> {
    if (attempt) {
      await commitChatFileManifest(target.folder, withAttempt(manifest, attempt))
    }
    return refusal
  }

  private async unchanged(
    target: ChatFileTarget,
    manifest: ChatFileManifest,
    attempt: ChatFileAttempt | undefined
  ): Promise<ChatFileSaveResult> {
    const { revision } = headOf(manifest)
    if (attempt) {
      await commitChatFileManifest(
        target.folder,
        withAttempt(manifest, attempt, { mine: revision, at: revision })
      )
    }
    return { status: 'saved', revision, unchanged: true }
  }

  /** Keeps the new text, says it is coming, then puts it at the path in one step. */
  private async publish(
    target: ChatFileTarget,
    manifest: ChatFileManifest,
    {
      content,
      by,
      sessionId,
      attempt
    }: Pick<ChatFileSave, 'content' | 'by' | 'sessionId' | 'attempt'>,
    options: { alone?: boolean; mine?: number } = {}
  ): Promise<Extract<ChatFileSaveResult, { status: 'saved' }>> {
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
    const disk = await writeDurably(folder, basename(target.path), content, async () => {
      const now = await readLatestChatFile(this.storeRoot, target)
      // A program wrote it since: the next open keeps its text, and this save is refused.
      if (now !== null && sha256(now.bytes) !== before) {
        throw new Error('Attachment changed. Close it and try again.')
      }
    })
    const next = withAttempt(withNewVersion(manifest, version, options), attempt, {
      mine,
      at: version.revision
    })
    const settled = await commitChatFileManifest(target.folder, {
      ...next,
      disk,
      ...(sessionId ? { told: { ...next.told, [sessionId]: version.revision } } : {})
    })
    this.changed(target, settled)
    return { status: 'saved', revision: version.revision }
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
