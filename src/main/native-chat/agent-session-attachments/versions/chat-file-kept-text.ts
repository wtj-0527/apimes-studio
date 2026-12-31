// The texts a chat's file has held, as its manifest lists them.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ChatFileBase,
  ChatFileVersion,
  ChatFileWriter
} from '#shared/chat-files/chat-file-edit'
import { diskSignatureOfUtf16Text } from '../../../filesystem/local-file-io/utf16-disk-signature'
import { diskSignatureOfUtf8 } from '../../../filesystem/local-file-io/utf8-disk-signature'
import {
  type ChatFileManifest,
  type KeptVersion,
  versionFileName,
  writeDurably
} from './chat-file-manifest'

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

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
