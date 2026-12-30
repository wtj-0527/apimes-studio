import type { Translate } from '../i18n/mobile-i18n'
import { resumeInterruptedUpload } from '../files/attachments/resume-interrupted-upload'
import { uploadStagedChatFile } from '../files/attachments/mobile-agent-session-attachment-upload'
import type { MobileNativeChatDraftDestination } from '../session/native-chat/composer/drafts/mobile-native-chat-draft-destination'
import {
  readMobileNativeChatDraftInputs,
  updateMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { issue, mb, uploadIssue, uploadPausedText } from './copy'
import { claimDraftFile, draftHoldsFile } from './draft-file-claim'
import { incomingImage } from './incoming-image'

/** One picked or shared file's card in the draft, and the upload behind it. */
export function incomingUpload(args: {
  owner: MobileNativeChatDraftDestination
  item: { key: string; name: string; size: number; mime?: string; transferred?: number }
  created: number
  sessionId: string
  /** Null while the computer is out of reach. */
  sender: Pick<RpcClient, 'sendRequest'> | null
  resume: boolean
  pipelined: boolean
  /** Aborted once a reconnect or leaving the chat hands the file to another upload. */
  stopped: AbortSignal
  retry: () => void
  read: (offset: number, size: number) => Promise<string>
  saveProgress: (bytes: number) => void
  report: (message: string) => void
  t: Translate
}) {
  const { owner, sender, resume, stopped, read, t } = args
  const { key, name, size, mime } = args.item
  const current = () => readMobileNativeChatDraftInputs(owner.scope)
  const change = (patch: Partial<ReturnType<typeof current>>) =>
    updateMobileNativeChatDraftInputs(owner, (input) => ({ ...input, ...patch }))
  let claim: ReturnType<typeof claimDraftFile> | null = null
  const cancelled = () => !owner.active || claim?.removed.aborted !== false
  const live = () => !stopped.aborted && !cancelled()
  let confirmed = args.item.transferred ?? 0

  function card(message: string, failed: boolean) {
    return {
      id: key,
      name,
      mime: mime ?? '',
      byteLength: size,
      path: null,
      progress: message,
      retryShare: failed ? args.retry : undefined
    }
  }

  /** The only step that adds a card. Nothing may await between the caller's checks and this. */
  function place(message: string, failed = false) {
    const files = current().files
    const next = card(message, failed)
    change({
      files: draftHoldsFile(owner, key)
        ? files.map((f) => (f.id === key ? next : f))
        : [...files, next]
    })
  }

  function begin() {
    place(
      confirmed && !sender
        ? uploadPausedText(confirmed, size, t)
        : t('incomingShare.pending', 'Pending')
    )
    if (sender) {
      claim = claimDraftFile(owner, key)
    }
  }

  function show(message: string, failed = false) {
    if (live()) {
      change({ files: current().files.map((f) => (f.id === key ? card(message, failed) : f)) })
    }
  }

  async function uploadFile(to: NonNullable<typeof sender>) {
    let last = -1
    const transfer = () =>
      uploadStagedChatFile(to, {
        sessionId: args.sessionId,
        name,
        key,
        size,
        resume,
        read,
        pipelined: args.pipelined,
        previous: confirmed,
        cancelled,
        paused: () => stopped.aborted,
        progress: (bytes, restarted) => {
          confirmed = bytes
          if (bytes < size && last > 0 && bytes - last < 512 * 1024) {
            return
          }
          last = bytes
          if (restarted && !bytes) {
            args.report(issue('restart', t))
          }
          show(`${mb(bytes)} / ${mb(size)} MB`)
          if (bytes) {
            args.saveProgress(bytes)
          }
        }
      })
    const stored = await (resume
      ? resumeInterruptedUpload(transfer, {
          confirmed: () => confirmed,
          active: live,
          stopped: [stopped, claim?.removed],
          onInterrupted: () => {
            last = -1
            show(uploadPausedText(confirmed, size, t))
          }
        })
      : transfer())
    if (live()) {
      change({
        files: current().files.map((f) =>
          f.id === key ? { ...f, progress: undefined, path: stored.path, name: stored.name } : f
        )
      })
    }
  }

  async function run() {
    try {
      if (!sender || !live()) {
        return
      }
      const image = await incomingImage({
        size,
        mime,
        read,
        current,
        live,
        stopped: [stopped, claim?.removed],
        sender,
        sessionId: args.sessionId,
        created: args.created,
        key,
        resume,
        onInterrupted: () => show(uploadPausedText(0, size, t))
      })
      if (!live()) {
        return
      }
      if (image) {
        change({
          files: current().files.filter((f) => f.id !== key),
          images: [...current().images, image]
        })
      } else {
        await uploadFile(sender)
      }
    } catch (error) {
      show(uploadIssue(error, t), true)
    } finally {
      claim?.release()
    }
  }

  const stored = () => [...current().files, ...current().images].some((f) => f.id === key && f.path)

  return { stored, place, begin, run }
}
