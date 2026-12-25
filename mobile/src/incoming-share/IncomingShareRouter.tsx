import { CHAT_RESUME_CAPABILITY } from '../../../src/shared/agent-session/agent-session-attachments'
import { startRuntimeStatusProbe } from '../transport/connection/runtime-status-probe'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Modal, Text, View, TextInput } from 'react-native'
import { usePathname, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useOpenHostStackRoute } from '../navigation/use-open-host-stack-route'
import { readWorkspaceRouteExecutionHost } from '../navigation/route-param-reader'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { mobileSessionRouteTarget } from '../session/mobile-session-route'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useRpcClientContext } from '../transport/connection/client-context'
import { useHostClient } from '../transport/connection/host-client-hooks'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../theme/themed-styles'
import { type, spacing } from '../theme/mobile-theme'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { composerInputStylesSheet } from '../components/composer-input/composer-input-styles'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import {
  onChatVisit,
  dismissShare,
  waitForChat,
  choose,
  refreshInbox,
  storage,
  updateNote
} from './inbox'
import { ShareSheet } from './ShareSheet'
import { type Batch, type Target, appendBatch } from './model'

type Inbox = Awaited<ReturnType<typeof refreshInbox>>
function OfflineDraft({
  batch,
  close,
  open
}: {
  batch: Batch
  close: () => void
  open: (t: Target) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const field = useThemedStyles(composerInputStylesSheet)
  const { state } = useHostClient(batch.target?.hostId)
  const [note, edit] = useState(batch.note ?? '')
  useEffect(() => {
    if (state === 'connected' && batch.target) {
      open(batch.target)
    }
  }, [state, batch.target, open])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgBase }}>
      <SheetHeader title={batch.target?.title} onClose={close} />
      <View style={{ flex: 1, padding: spacing.lg, justifyContent: 'flex-end', gap: spacing.md }}>
        <Text style={[type.footnote, { color: colors.textSecondary }]}>
          {t('incomingShare.sendWhenConnected', 'Send when the computer reconnects')}
        </Text>
        <View style={field.box}>
          {batch.items
            .filter((i) => i.name)
            .map((i) => (
              <Text
                numberOfLines={1}
                key={i.key}
                style={[type.footnote, { color: colors.textSecondary }]}
              >
                {t('incomingShare.pending', 'Pending')} · {i.name}
              </Text>
            ))}
          <Text numberOfLines={3} style={[type.body, { color: colors.textPrimary }]}>
            {appendBatch('', [], { ...batch, note: '' }).text}
          </Text>
          <TextInput
            multiline
            maxLength={4096}
            value={note}
            placeholder={t('incomingShare.note', 'Add a note')}
            placeholderTextColor={colors.textSecondary}
            style={[type.body, { color: colors.textPrimary }]}
            onChangeText={(text) => {
              edit(text)
              void updateNote(batch.id, text).catch(() => undefined)
            }}
          />
        </View>
        <SheetPrimaryButton disabled label={t('incomingShare.send', 'Send')} onPress={() => {}} />
      </View>
    </SafeAreaView>
  )
}

function useNeedsDesktopUpdate(enabled: boolean) {
  const ctx = useRpcClientContext()
  const [required, setRequired] = useState(false)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let stops: (() => void)[] = []
    function check() {
      stops.forEach((stop) => stop())
      const connected = ctx
        .getAllClients()
        .filter(({ hostId }) => ctx.getKnownState(hostId) === 'connected')
      const unsupported = new Set<string>()
      setRequired(false)
      stops = connected.map(({ client, hostId }) =>
        startRuntimeStatusProbe(client, (status) => {
          if (status && !status.capabilities?.includes(CHAT_RESUME_CAPABILITY)) {
            unsupported.add(hostId)
            setRequired(unsupported.size === connected.length)
          }
        })
      )
    }
    const unsubscribe = ctx.subscribeAllHosts(check)
    check()
    return () => {
      unsubscribe()
      stops.forEach((stop) => stop())
    }
  }, [ctx, enabled])
  return enabled && required
}

export function IncomingShareRouter() {
  const [inbox, set] = useState<Inbox>()
  const [uris, setUris] = useState<Record<string, string>>({})
  const router = useRouter()
  const pathname = usePathname()
  const pairing = useRef(false)
  const openRoute = useOpenHostStackRoute(true)
  const ctx = useRpcClientContext()
  const open = useCallback(
    (t: Target) => {
      set(undefined)
      openRoute(
        t.hostId,
        mobileSessionRouteTarget({
          hostId: t.hostId,
          worktreeId: t.worktreeId,
          executionHost: readWorkspaceRouteExecutionHost(t.executionHost),
          paneKey: chatPaneKey(t.sessionId)
        })
      )
    },
    [openRoute]
  )
  const refresh = useCallback(
    (trigger: 'foreground' | 'chat' = 'foreground') => {
      if (!storage) {
        return
      }
      void refreshInbox(trigger)
        .then(async (next) => {
          const [first] = next.batches
          if (!first) {
            return
          }
          if (first.target && ctx.getKnownState(first.target.hostId) === 'connected') {
            open(first.target)
            return
          }
          const images: Record<string, string> = {}
          for (const item of first.items) {
            if (item.key && item.mime?.startsWith('image/') && storage) {
              images[item.key] = await storage.uri(first.id, item.key)
            }
          }
          setUris(images)
          set(next)
        })
        .catch(() => undefined)
    },
    [ctx, open]
  )
  useEffect(() => {
    refresh()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh()
      }
    })
    const stop = onChatVisit(() => refresh('chat'))
    return () => {
      stop()
      sub.remove()
    }
  }, [refresh])
  useEffect(() => {
    if (pairing.current && !pathname.startsWith('/pair')) {
      pairing.current = false
      refresh('chat')
    }
  }, [pathname, refresh])
  const batch = inbox?.batches[0]
  const updateRequired = useNeedsDesktopUpdate(
    !!inbox?.paired && !inbox.targets.length && !batch?.target
  )
  if (!batch || !inbox) {
    return null
  }
  const hide = () => set(undefined)
  const close = () => {
    hide()
    void dismissShare(batch.id).catch(() => undefined)
  }
  const defer = () => {
    hide()
    void waitForChat(batch.id).catch(() => undefined)
  }
  return (
    <Modal visible onRequestClose={close} animationType="slide">
      {batch.target ? (
        <OfflineDraft batch={batch} open={open} close={close} />
      ) : (
        <ShareSheet
          key={batch.id}
          batch={batch}
          targets={inbox.targets}
          paired={inbox.paired}
          updateRequired={updateRequired}
          chooseChat={() => {
            defer()
            router.navigate({ pathname: '/', params: { shareChat: batch.id } })
          }}
          uris={uris}
          online={(id) => {
            const state = ctx.getKnownState(id)
            return state === 'connected' ? true : state === 'disconnected' ? false : undefined
          }}
          close={close}
          hide={hide}
          pair={() => {
            defer()
            pairing.current = true
            router.push('/pair-scan')
          }}
          submit={async (b, t) => {
            await choose(b, t)
            if (ctx.getKnownState(t.hostId) === 'connected') {
              open(t)
            } else {
              set({ ...inbox, batches: [{ ...b, target: t }] })
            }
          }}
        />
      )}
    </Modal>
  )
}
