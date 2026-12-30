import {
  base64DecodedByteLength,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES,
  CHAT_UPLOAD_LIMITS,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  agentSessionPastedImageName
} from '../../../src/shared/agent-session/agent-session-attachments'
import { detectImageFileExtension } from '../../../src/shared/file-content/image-file-signature'
import { decodeBase64Bytes } from '../transport/encryption/base64-byte-codec'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { fitMobileAgentImage } from '../files/attachments/mobile-agent-image-fit'
import { isLogicalClientCutoverError } from '../transport/connection/logical-client-cutover-error'
import { isRpcDeliveryUnknown } from '../transport/rpc/rpc-delivery-ambiguity'
import {
  resumeInterruptedUpload,
  throwAsInterrupted
} from '../files/attachments/resume-interrupted-upload'
import { uploadMobileAgentSessionAttachment } from '../files/attachments/mobile-agent-session-attachment-upload'
export function imageTotal(images: readonly { previewUri: string }[]) {
  return images.reduce(
    (sum, i) =>
      sum +
      (i.previewUri.startsWith('data:')
        ? base64DecodedByteLength(i.previewUri.slice(i.previewUri.indexOf(',') + 1))
        : 0),
    0
  )
}
export async function incomingImage({
  size,
  mime,
  read,
  current,
  live,
  sender,
  sessionId,
  created,
  key,
  resume,
  stopped,
  onInterrupted
}: {
  size: number
  mime?: string
  read: (offset: number, n: number) => Promise<string>
  current: () => { images: readonly { previewUri: string }[] }
  live: () => boolean
  sender: Pick<RpcClient, 'sendRequest'>
  sessionId: string
  created: number
  key: string
  resume: boolean
  stopped: readonly (AbortSignal | undefined)[]
  onInterrupted: () => void
}) {
  const signature = size ? decodeBase64Bytes(await read(0, Math.min(64, size))) : new Uint8Array()
  if (mime?.startsWith('image/') || detectImageFileExtension(signature)) {
    if (
      size > CHAT_UPLOAD_LIMITS.imageBytes ||
      current().images.length >= AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT
    ) {
      throw new Error('images')
    }
    let data = ''
    for (let offset = 0; offset < size; offset += 384 * 1024) {
      if (!live()) {
        return
      }
      data += await read(offset, Math.min(384 * 1024, size - offset))
    }
    const image = await fitMobileAgentImage({ base64: data, mime })
    if (!live()) {
      return
    }
    if (
      imageTotal(current().images) + base64DecodedByteLength(image.base64) >
      AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
    ) {
      throw new Error('images')
    }
    const ext = detectImageFileExtension(decodeBase64Bytes(image.base64.slice(0, 64)))
    const upload = () =>
      uploadMobileAgentSessionAttachment(sender, {
        sessionId,
        name: agentSessionPastedImageName(created, key, ext),
        base64: image.base64,
        live,
        ...(resume ? { pasteId: key } : {})
      })
    const stored = await (resume
      ? resumeInterruptedUpload(
          () =>
            upload().catch((error: unknown) => {
              if (isRpcDeliveryUnknown(error) || isLogicalClientCutoverError(error)) {
                throwAsInterrupted(error)
              }
              throw error
            }),
          { confirmed: () => 0, active: live, stopped, onInterrupted }
        )
      : upload())
    if (!live()) {
      return
    }
    return {
      id: key,
      path: stored.path,
      previewUri: `data:${image.mime ?? 'image/jpeg'};base64,${image.base64}`
    }
  }
  return null
}
