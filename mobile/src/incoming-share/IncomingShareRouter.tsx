import { ShareSnapshot } from './use-share-snapshot'
import { ShareNote } from './ShareNote'
import { openShare, SavedOffline } from './open-share'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Modal, ScrollView, Text, View } from 'react-native'
import * as Linking from 'expo-linking'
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
import { type, spacing } from '../theme/mobile-theme'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { dismissShare, waitForPairing, refreshInbox, storage, updateNote } from './inbox'
import { ShareSheet } from './ShareSheet'
import { isShareArrivalLink } from './share-arrival-link'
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
            <ShareNote
              short={short}
              value={note}
              placeholder={t('incomingShare.note', 'Add a note')}
              onChangeText={(text) => {
                edit(text)
                void updateNote(batch.id, text).catch(() => undefined)
              }}
            />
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
  return (
    <>
      {storage?.pickerVersion === 2 ? <ShareSnapshot /> : null}
      <ShareArrivals />
    </>
  )
}
function ShareArrivals() {
  const [inbox, setInbox] = useState<Inbox>()
  const shown = useRef<Batch>(undefined)
  const reading = useRef<Promise<void>>(Promise.resolve())
  const set = useCallback((next?: Inbox) => {
    shown.current = next?.batches[0]
    setInbox(next)
  }, [])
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
    [openRoute, set]
  )
  const refresh = useCallback(() => {
    if (!storage) {
      return
    }
    // One at a time: opening from a share fires twice, and the second must see what the first showed.
    reading.current = reading.current
      .then(() => refreshInbox(shown.current ? 'arrival' : 'foreground'))
      .then(async (next) => {
        const [first] = next.batches
        if (!first) {
          return
        }
        const replaced = shown.current
        if (replaced && replaced.id !== first.id) {
          // The newer share takes the screen; the unfinished one returns the next time the app opens.
          await waitForPairing(replaced.id).catch(() => undefined)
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
      .catch(() => console.warn('[share] inbox read failed'))
  }, [ctx, open, set])
  useEffect(() => {
    refresh()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh()
      }
    })
    // A share can arrive while the app is already active, with no state change to read it on.
    const links = Linking.addEventListener('url', ({ url }) => {
      if (isShareArrivalLink(url)) {
        refresh()
      }
    })
    return () => {
      sub.remove()
      links.remove()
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
            const superseded = () => !!shown.current && shown.current.id !== b.id
            try {
              const target = await openShare(b, choice, ctx.getExistingClient(choice.hostId))
              if (!superseded()) {
                open(target)
              }
            } catch (error) {
              if (error instanceof SavedOffline) {
                if (!superseded()) {
                  hide()
                }
                return
              }
              throw error
            }
          }}
        />
      )}
    </Modal>
  )
}
