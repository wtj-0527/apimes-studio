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
import { imageTotal } from './incoming-image'
import { draftHoldsFile } from './draft-file-claim'
import { incomingUpload } from './incoming-upload'
import { incomingDraft, shareVerb, validateItems, type ShareRequest, type Batch } from './model'
import { issue, shareIssueText } from './copy'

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
  const placed = useRef(new Set<string>())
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
      const stop = new AbortController()
      const live = () => !stop.signal.aborted && owner.active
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
          if (placed.current.has(key) && !draftHoldsFile(owner, key)) {
            // Removed while a reconnect was reloading this batch.
            void fileCall({ action: 'remove', id: batch.id, key }).catch(ignore)
            continue
          }
          placed.current.add(key)
          keys.add(key)
          const upload = incomingUpload({
            owner,
            item: { key, name, size, mime, transferred: item.transferred },
            created: batch.created,
            sessionId: target.sessionId,
            sender: connected ? client : null,
            resume,
            pipelined,
            stopped: stop.signal,
            retry: () => retry((n) => n + 1),
            read: (offset, bytes) => readShareChunk(fileCall, batch.id, key, offset, bytes),
            saveProgress: (bytes) => {
              void call({ ...target, action: 'progress', id: batch.id, key, bytes }).catch(ignore)
            },
            report,
            t
          })
          if (upload.stored()) {
            continue
          }
          if (item.error) {
            upload.place(issue(item.error, t), true)
            continue
          }
          upload.begin()
          if (connected && client) {
            queue.current = queue.current.then(upload.run)
          }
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
        stop.abort()
        watchers.forEach((unwatch) => unwatch())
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
