import { ensureBotHomeChat } from '../bots/host-bots-read'
import { botPlaceClient } from '../bots/use-open-bot-home'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Modal, ScrollView, Text, View, TextInput } from 'react-native'
import { usePathname, useRouter } from 'expo-router'
import { ShareFrame } from './ShareFrame'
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
import { dismissShare, waitForPairing, choose, refreshInbox, storage, updateNote } from './inbox'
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
    <ShareFrame backgroundColor={colors.bgBase}>
      {(compact, short) => (
        <>
          <SheetHeader title={batch.target?.title} onClose={close} />
          <View
            style={{
              flex: 1,
              paddingHorizontal: spacing.lg,
              paddingVertical: compact ? spacing.xs : spacing.lg,
              justifyContent: 'flex-end',
              gap: compact ? spacing.xs : spacing.md
            }}
          >
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
              <Text style={[type.footnote, { color: colors.textSecondary }]}>
                {t('incomingShare.sendWhenConnected', 'Send when the computer reconnects')}
              </Text>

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
            </ScrollView>
            <View style={field.box}>
              <TextInput
                multiline
                maxLength={4096}
                value={note}
                placeholder={t('incomingShare.note', 'Add a note')}
                placeholderTextColor={colors.textSecondary}
                style={[
                  type.body,
                  {
                    color: colors.textPrimary,
                    maxHeight: short ? type.body.lineHeight : type.body.lineHeight * 3
                  }
                ]}
                onChangeText={(text) => {
                  edit(text)
                  void updateNote(batch.id, text).catch(() => undefined)
                }}
              />
            </View>
            <SheetPrimaryButton
              size={short ? 'compact' : 'default'}
              disabled
              label={t('incomingShare.send', 'Send')}
              onPress={() => {}}
            />
          </View>
        </>
      )}
    </ShareFrame>
  )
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
  const refresh = useCallback(() => {
    if (!storage) {
      return
    }
    void refreshInbox('foreground')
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
  }, [ctx, open])
  useEffect(() => {
    refresh()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh()
      }
    })
    return () => {
      sub.remove()
    }
  }, [refresh])
  useEffect(() => {
    if (pairing.current && !pathname.startsWith('/pair')) {
      pairing.current = false
      refresh()
    }
  }, [pathname, refresh])
  const batch = inbox?.batches[0]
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
    void waitForPairing(batch.id).catch(() => undefined)
  }
  return (
    <Modal
      statusBarTranslucent
      navigationBarTranslucent
      visible
      onRequestClose={close}
      animationType="slide"
    >
      {batch.target ? (
        <OfflineDraft batch={batch} open={open} close={close} />
      ) : (
        <ShareSheet
          key={batch.id}
          batch={batch}
          recent={inbox.targets}
          hosts={inbox.hosts}
          uris={uris}
          close={close}
          hide={hide}
          pair={() => {
            defer()
            pairing.current = true
            router.push('/pair-scan')
          }}
          submit={async (b, choice) => {
            let t: Target = choice
            if (choice.home && choice.bot && !choice.sessionId) {
              const paired = ctx.getExistingClient(choice.hostId)
              if (!paired) {
                throw new Error('Offline')
              }
              const client = botPlaceClient(paired, {
                pairedHostId: choice.hostId,
                executionHost:
                  readWorkspaceRouteExecutionHost(choice.executionHost) ?? LOCAL_EXECUTION_HOST_ID
              })
              const { sessionId } = await ensureBotHomeChat(client, choice.bot.id)
              if (!sessionId) {
                throw new Error('No chat')
              }
              t = { ...choice, sessionId }
            }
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
