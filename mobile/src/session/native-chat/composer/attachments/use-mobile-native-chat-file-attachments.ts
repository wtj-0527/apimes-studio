import { createNonSecureContextUuid as createUuidV4 } from '../../../../../../src/shared/identifiers/non-secure-context-uuid'
import {
  readMobileNativeChatDraftInputs,
  useMobileNativeChatDraftInputs,
  updateMobileNativeChatDraftInputs,
  mobileNativeChatDraftDestination,
  type MobileNativeChatDraftDestination
} from '../drafts/mobile-native-chat-draft-inputs'
import { useCallback } from 'react'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { useMediaPicker } from '../../../../platform/media-picking/media-picker'
import type { PickedMobileFile } from '../../../../platform/media-picking/media-picker-contract'
import { encodeBase64Bytes } from '../../../../transport/encryption/base64-byte-codec'
import { agentSessionPastedTextName } from '../../../../../../src/shared/agent-session/agent-session-attachments'
import { uploadMobileAgentSessionAttachment } from '../../../../files/attachments/mobile-agent-session-attachment-upload'
import { agentReadablePickedFile } from '../../../../files/attachments/mobile-agent-image-fit'
import {
  uploadPickedNativeChatFiles,
  type PendingNativeChatFile
} from './mobile-native-chat-file-attachment'

type ShowToast = (message: string, durationMs?: number) => void

export type MobileNativeChatFileAttachments = {
  readonly files: readonly PendingNativeChatFile[]
  readonly notice: string | null
  readonly dismissNotice: () => void
  readonly attachFiles: () => Promise<void>
  /** Stores a long paste as a "Pasted text" file, as desktop does; null when no upload can start. */
  readonly attachPastedText: ((text: string) => Promise<void>) | null
  // Drop only files removed or carried by this send; attachments added while sending must survive.
  readonly removeFiles: (
    ids: readonly string[],
    destination?: MobileNativeChatDraftDestination
  ) => void
}

export function useMobileNativeChatFileAttachments(args: {
  client: RpcClient | null
  sessionId: string | null
  scopeKey: string | null
  enabled: boolean
  /** For a box that draws no `notice` over its chips; the chat composer draws it there instead. */
  showToast?: ShowToast
  /** False once the draft holds all it can send: the pick stops before reading more. */
  admits?: () => boolean
}): MobileNativeChatFileAttachments {
  const { client, sessionId, scopeKey, enabled, showToast, admits } = args

  const picker = useMediaPicker()
  const files = useMobileNativeChatDraftInputs(scopeKey, 'files')
  const notice = useMobileNativeChatDraftInputs(scopeKey, 'notice') ?? null

  const updateScope = useCallback(
    (
      scope: string | MobileNativeChatDraftDestination,
      next: (current: readonly PendingNativeChatFile[]) => readonly PendingNativeChatFile[]
    ) =>
      updateMobileNativeChatDraftInputs(scope, (current) => ({
        ...current,
        files: next(current.files)
      })),
    []
  )

  const attach = useCallback(
    async (picked: () => AsyncIterable<PickedMobileFile>): Promise<void> => {
      const scope = scopeKey
      if (!client || !sessionId || !scope || !enabled) {
        return
      }
      const destination = mobileNativeChatDraftDestination(scope)
      updateMobileNativeChatDraftInputs(destination, (current) => ({
        ...current,
        notice: undefined,
        pending: (current.pending ?? 0) + 1
      }))
      try {
        await uploadPickedNativeChatFiles({
          canContinue: () => destination.active && admits?.() !== false,
          picked: picked(),
          upload: async (picked) => {
            const file = await agentReadablePickedFile(picked)
            return uploadMobileAgentSessionAttachment(client, {
              sessionId,
              name: file.name,
              base64: file.base64
            })
          },
          nextId: createUuidV4,
          onPicked: (file) => updateScope(destination, (current) => [...current, file]),
          onStored: (id, stored) =>
            updateScope(destination, (current) =>
              current.map((file) =>
                file.id === id ? { ...file, name: stored.name, path: stored.path } : file
              )
            ),
          onFailed: (id) =>
            updateScope(destination, (current) => current.filter((file) => file.id !== id)),
          onError: (message) => {
            updateMobileNativeChatDraftInputs(destination, (current) => ({
              ...current,
              notice: message
            }))
            if (destination.active) {
              showToast?.(message)
            }
          }
        })
      } finally {
        updateMobileNativeChatDraftInputs(destination, (current) => ({
          ...current,
          pending: Math.max(0, (current.pending ?? 0) - 1)
        }))
      }
    },
    [admits, client, enabled, scopeKey, sessionId, showToast, updateScope]
  )
  const attachFiles = useCallback(() => {
    if (!client || !enabled || !sessionId || !scopeKey || admits?.() === false) {
      return Promise.resolve()
    }
    const incoming = readMobileNativeChatDraftInputs(scopeKey).incoming
    return incoming ? incoming.pick() : attach(() => picker.pickFiles())
  }, [attach, picker, scopeKey, client, enabled, sessionId, admits])
  const attachPastedText = useCallback(
    (text: string) =>
      attach(async function* () {
        const bytes = new TextEncoder().encode(text)
        yield {
          name: agentSessionPastedTextName(Date.now(), createUuidV4()),
          mime: 'text/plain',
          byteLength: bytes.byteLength,
          base64: encodeBase64Bytes(bytes)
        }
      }),
    [attach]
  )

  const removeFiles = useCallback(
    (ids: readonly string[], destination?: MobileNativeChatDraftDestination) => {
      const target = destination ?? scopeKey
      if (target) {
        const removed = new Set(ids)
        updateScope(target, (current) => current.filter((file) => !removed.has(file.id)))
      }
    },
    [scopeKey, updateScope]
  )

  const dismissNotice = useCallback(() => {
    if (scopeKey) {
      updateMobileNativeChatDraftInputs(scopeKey, (current) => ({ ...current, notice: undefined }))
    }
  }, [scopeKey])

  const canAttach = Boolean(client && sessionId && scopeKey && enabled)
  return {
    files,
    notice,
    dismissNotice,
    attachFiles,
    attachPastedText: canAttach ? attachPastedText : null,
    removeFiles
  }
}
