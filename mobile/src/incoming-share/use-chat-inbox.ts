import { mergeShares, readShareChunk, type ShareFileCall } from './merge-shares'
import { AGENT_SESSION_ATTACHMENT_PIPELINED_UPLOAD_RUNTIME_CAPABILITY as PIPELINED_UPLOAD } from '../../../src/shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { recomputeOn } from '../hooks/recompute-on'
import { watchDraft } from './watch-draft'
import { useCallback, useState, useRef } from 'react'
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { CHAT_RESUME_CAPABILITY } from '../../../src/shared/agent-session/agent-session-attachments'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useOptionalRouteCapability } from '../worktree/execution-hosts/use-route-capability'
import { usePageBridgeClientIfPresent } from '../transport/connection/client-context.web'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import {
  mobileNativeChatDraftDestination,
  readMobileNativeChatDraftInputs,
  updateMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'
import {
  loadMobileNativeChatDrafts,
  flushMobileNativeChatDraftSave
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-persistence'
import {
  readMobileNativeChatDraftText,
  setMobileNativeChatDraftText
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-store'
import { incomingImage, imageTotal } from './incoming-image'
import { resumeInterruptedUpload } from '../files/attachments/resume-interrupted-upload'
import { uploadStagedChatFile } from '../files/attachments/mobile-agent-session-attachment-upload'
import { incomingDraft, shareVerb, validateItems, type ShareRequest, type Batch } from './model'
import { issue, mb, uploadIssue, uploadPausedText, shareIssueText } from './copy'

export function useChatInbox(args: {
  scope: string | null
  hostId: string
  worktreeId: string
  executionHost?: string
  sessionId?: string
  title?: string
  client: RpcClient | null
  connected: boolean
}) {
  const { scope, hostId, worktreeId, executionHost, sessionId, title, client, connected } = args
  const t = useMobileTranslation()
  const bridge = usePageBridgeClientIfPresent()
  const resume = useOptionalRouteCapability(CHAT_RESUME_CAPABILITY)
  const pipelined = useOptionalRouteCapability(PIPELINED_UPLOAD)
  const queue = useRef(Promise.resolve())
  const { paneIntent } = useLocalSearchParams<{ paneIntent?: string }>()
  const [attempt, retry] = useState(0)
  useFocusEffect(
    useCallback(() => {
      if (
        !scope ||
        !sessionId ||
        !bridge?.getShellSession()?.grants.native.includes('native.share.inbox')
      ) {
        return
      }
      const target = { worktreeId, executionHost, sessionId }
      const call = async (request: ShareRequest) =>
        shareVerb.result.parse((await bridge.callNativeVerb('native.share.inbox', request)).result)
      const fileCall: ShareFileCall = (request) => call({ ...target, ...request })
      const owner = mobileNativeChatDraftDestination(scope)
      const current = () => readMobileNativeChatDraftInputs(owner.scope)
      const change = (patch: Partial<ReturnType<typeof current>>) =>
        updateMobileNativeChatDraftInputs(owner, (input) => ({ ...input, ...patch }))
      let active = true
      const live = () => active && owner.active
      const watchers: (() => void)[] = []
      const ignore = () => undefined
      const report = (message: string) => {
        if (live()) {
          change({ notice: message })
        }
      }
      function accept(batch: Batch) {
        if (!live()) {
          return
        }
        const before = current()
        const already = before.imported?.includes(batch.id)
        const existingImages = before.images.filter(
          (image) => !batch.items.some((i) => i.key === image.id)
        )
        const items = validateItems(batch.items, existingImages.length, imageTotal(existingImages))
        const errors = items
          .filter((i) => i.error && !i.key)
          .map((i) => shareIssueText(i.name, issue(i.error, t)))
        if (errors.length) {
          report(errors.join('\n'))
        }
        const result = incomingDraft(
          readMobileNativeChatDraftText(owner.scope),
          before.imported ?? [],
          batch,
          items
        )
        if (!result) {
          return
        }
        if (!already) {
          setMobileNativeChatDraftText(owner, result.text)
          change({ imported: result.applied })
        }
        const keys = new Set<string>()
        for (const item of result.files) {
          const { key, name, size, mime } = item
          if (!key || !name || size === undefined) {
            continue
          }
          keys.add(key)
          const present = () => [...current().files, ...current().images].find((f) => f.id === key)
          if (present()?.path) {
            continue
          }
          const progress = (message: string, failed = false) => {
            if (!live()) {
              return
            }
            const files = current().files
            const file = {
              id: key,
              name,
              mime: mime ?? '',
              byteLength: size,
              path: null,
              progress: message,
              retryShare: failed ? () => retry((n) => n + 1) : undefined
            }
            change({
              files: present() ? files.map((f) => (f.id === key ? file : f)) : [...files, file]
            })
          }
          if (item.error) {
            progress(issue(item.error, t), true)
            continue
          }
          let confirmed = item.transferred ?? 0
          progress(
            confirmed && !connected
              ? uploadPausedText(confirmed, size, t)
              : t('incomingShare.pending', 'Pending')
          )
          if (!connected || !client) {
            continue
          }
          const sender = client
          const read = (offset: number, size: number) =>
            readShareChunk(fileCall, batch.id, key, offset, size)
          const cancelled = () => !owner.active || !present()
          const upload = async () => {
            if (!live() || cancelled()) {
              return
            }
            let last = -1
            try {
              const image = await incomingImage({
                size,
                mime,
                read,
                current,
                live: () => live() && !cancelled(),
                sender,
                sessionId: target.sessionId,
                created: batch.created,
                key,
                resume,
                onInterrupted: () => progress(uploadPausedText(0, size, t))
              })
              if (!live() || cancelled()) {
                return
              }
              if (image) {
                change({
                  files: current().files.filter((f) => f.id !== key),
                  images: [...current().images, image]
                })
              } else {
                const transfer = () =>
                  uploadStagedChatFile(sender, {
                    sessionId: target.sessionId,
                    name,
                    key,
                    size,
                    resume,
                    read,
                    pipelined,
                    previous: confirmed,
                    cancelled,
                    paused: () => !active,
                    progress: (bytes, restarted) => {
                      confirmed = bytes
                      if (bytes < size && last > 0 && bytes - last < 512 * 1024) {
                        return
                      }
                      last = bytes
                      if (restarted && !bytes) {
                        report(issue('restart', t))
                      }
                      progress(`${mb(bytes)} / ${mb(size)} MB`)
                      if (bytes) {
                        void call({
                          ...target,
                          action: 'progress',
                          id: batch.id,
                          key,
                          bytes
                        }).catch(ignore)
                      }
                    }
                  })
                const stored = await (resume
                  ? resumeInterruptedUpload(transfer, {
                      confirmed: () => confirmed,
                      active: () => live() && !cancelled(),
                      onInterrupted: () => {
                        last = -1
                        progress(uploadPausedText(confirmed, size, t))
                      }
                    })
                  : transfer())
                if (live() && !cancelled()) {
                  change({
                    files: current().files.map((f) =>
                      f.id === key
                        ? { ...f, progress: undefined, path: stored.path, name: stored.name }
                        : f
                    )
                  })
                }
              }
            } catch (error) {
              if (!live() || cancelled()) {
                return
              }
              progress(uploadIssue(error, t), true)
            }
          }
          queue.current = queue.current.then(upload)
        }
        void flushMobileNativeChatDraftSave(owner.scope)
          .then(() => call({ ...target, action: 'opened', id: batch.id }))
          .catch(ignore)
        watchers.push(
          watchDraft(owner.scope, keys, (key) => {
            void call({ ...target, action: 'remove', id: batch.id, key }).catch(ignore)
            if (!key) {
              change({ imported: current().imported?.filter((id) => id !== batch.id) })
            }
          })
        )
      }
      const load = async () => {
        const { batches } = await call({
          ...target,
          action: 'visit',
          title: (title || sessionId).slice(0, 512)
        })
        if (!live() || !(await loadMobileNativeChatDrafts(hostId, worktreeId)) || !live()) {
          return
        }
        change({
          notice: undefined,
          incoming: {
            close: () => {
              void call({ ...target, action: 'closed' }).catch(ignore)
            },
            retry: () => retry((n) => n + 1),
            pick: async () => {
              try {
                const reply = await call({ ...target, action: 'pick' })
                for (const batch of reply.batches ?? []) {
                  if (live() && batch.items.some((item) => !item.error)) {
                    retry((n) => n + 1)
                  } else {
                    accept(batch)
                  }
                }
              } catch {
                report(issue('read', t))
              }
            }
          }
        })
        await mergeShares(batches ?? [], {
          live,
          accept,
          imported: (id) => current().imported?.includes(id) ?? false,
          present: (key) =>
            [...current().files, ...current().images].some((item) => item.id === key),
          text: () => readMobileNativeChatDraftText(owner.scope),
          call: fileCall
        })
      }
      void recomputeOn([paneIntent, attempt], load).catch(() => {
        console.warn('[share] visit unavailable')
        report(issue('read', t))
      })
      return () => {
        active = false
        watchers.forEach((stop) => stop())
      }
    }, [
      scope,
      sessionId,
      bridge,
      hostId,
      worktreeId,
      executionHost,
      client,
      connected,
      title,
      resume,
      pipelined,
      t,
      paneIntent,
      attempt
    ])
  )
}
