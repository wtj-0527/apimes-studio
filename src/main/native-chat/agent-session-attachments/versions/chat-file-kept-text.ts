// The texts a chat's file has held, as its manifest lists them.
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ChatFileBase,
  ChatFileVersion,
  ChatFileWriter
} from '#shared/chat-files/chat-file-edit'
import { renameFileWithWindowsRetryAsync } from '#shared/file-write/windows-retry-file-operations'
import { diskSignatureOfUtf16Text } from '../../../filesystem/local-file-io/utf16-disk-signature'
import { diskSignatureOfUtf8 } from '../../../filesystem/local-file-io/utf8-disk-signature'
import { AGENT_SESSION_ATTACHMENT_PART_FILE } from '../agent-session-attachment-references'
import {
  type ChatFileManifest,
  commitChatFileManifest,
  type DiskMark,
  type KeptVersion,
  sha256,
  versionFileName,
  writeDurably
} from './chat-file-manifest'

export function headOf(manifest: ChatFileManifest): KeptVersion {
  return versionOf(manifest, manifest.head)
}

export function versionOf(manifest: ChatFileManifest, revision: number): KeptVersion {
  const version = manifest.versions.find((kept) => kept.revision === revision)
  if (!version) {
    throw new Error('This version is no longer kept.')
  }
  return version
}

export function shownVersion(manifest: ChatFileManifest, version: KeptVersion): ChatFileVersion {
  return {
    revision: version.revision,
    at: version.at,
    size: version.size,
    by: version.by,
    ...(version.revision === manifest.head ? { current: true as const } : {}),
    ...(version.revision === 0 ? { original: true as const } : {})
  }
}

/** Writes a text beside its file, as the manifest's next version. */
export async function keepText(
  folder: string,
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
  await writeDurably(folder, versionFileName(version), content)
  return version
}

export async function versionText(folder: string, version: KeptVersion): Promise<Buffer> {
  const bytes = await readFile(join(folder, versionFileName(version)))
  if (sha256(bytes) !== version.sha256) {
    throw new Error('This version is damaged.')
  }
  return bytes
}

/** The version a save says it started from. */
export async function baseVersionOf(
  folder: string,
  manifest: ChatFileManifest,
  base: ChatFileBase | undefined,
  oldest = false
): Promise<KeptVersion | undefined> {
  const head = headOf(manifest)
  const inOrder = oldest ? manifest.versions : [head, ...manifest.versions.toReversed()]
  if (!base) {
    return undefined
  }
  if ('revision' in base) {
    return inOrder.find(({ revision }) => revision === base.revision)
  }
  if ('sha256' in base) {
    return inOrder.find((version) => version.sha256 === base.sha256)
  }
  for (const version of inOrder) {
    const bytes = await versionText(folder, version).catch(() => null)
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

/** Starts a file's versions with the text it was sent with. */
export async function keepFirstText(
  target: { path: string; name: string; folder: string },
  { bytes: disk, mark }: { bytes: Buffer; mark: DiskMark }
): Promise<void> {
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
