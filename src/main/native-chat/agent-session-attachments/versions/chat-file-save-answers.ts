// Saves that leave the chat's file as it is. The attempt is noted before it is answered, so an older one still
// on its way changes nothing.
import type { ChatFileSaveResult } from '#shared/chat-files/chat-file-edit'
import { type NumberedAttempt, withAttempt } from './chat-file-attempts'
import { headOf, keepText } from './chat-file-kept-text'
import {
  type ChatFileManifest,
  commitChatFileManifest,
  type KeptVersion,
  sha256
} from './chat-file-manifest'

export async function refuse(
  folder: string,
  manifest: ChatFileManifest,
  request: NumberedAttempt,
  refusal: Exclude<ChatFileSaveResult, { status: 'saved' }>
): Promise<ChatFileSaveResult> {
  if (request.attempt) {
    await commitChatFileManifest(folder, withAttempt(manifest, request))
  }
  return refusal
}

export async function unchanged(
  folder: string,
  manifest: ChatFileManifest,
  request: NumberedAttempt
): Promise<ChatFileSaveResult> {
  const { revision } = headOf(manifest)
  if (request.attempt) {
    await commitChatFileManifest(folder, withAttempt(manifest, request, revision))
  }
  return { status: 'saved', revision, unchanged: true }
}

/** Keeps the text as a version only. */
export async function keepAside(
  folder: string,
  manifest: ChatFileManifest,
  request: NumberedAttempt & { content: Buffer }
): Promise<KeptVersion> {
  const { content, by, attempt } = request
  const digest = sha256(content)
  const held = manifest.versions.find((version) => version.sha256 === digest && !version.folded)
  if (held) {
    if (attempt) {
      await commitChatFileManifest(folder, withAttempt(manifest, request))
    }
    return held
  }
  const version = { ...(await keepText(folder, manifest, content, by)), aside: true as const }
  await commitChatFileManifest(folder, {
    ...withAttempt(manifest, request),
    versions: [...manifest.versions, version]
  })
  return version
}
