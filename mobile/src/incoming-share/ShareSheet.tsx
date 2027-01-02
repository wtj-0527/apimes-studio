import { ShareNote } from './ShareNote'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { SharePicker } from './SharePicker'
import { canResumeChoice, selectedTarget, selectionKey } from './share-directory'
import { usePickerOrder } from '../host-catalog/selection/use-picker-order'
import { useCalmHomeHostStates } from '../home/use-calm-home-host-states'
import { projectHomeHostConnections } from '../home/home-host-connection-projection'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, View, Text, Pressable } from 'react-native'
import { ShareFrame } from './ShareFrame'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { useShareTargets } from './use-share-targets'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { sortHostsForDisplay } from '../host-catalog/host-catalog-selection'
import type { ShareTarget } from './share-targets'
import { Monitor, X, AlertCircle } from '../components/icons/app-icons'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { type, spacing } from '../theme/mobile-theme'
import { MobileNativeChatComposerAttachments } from '../session/native-chat/composer/attachments/MobileNativeChatComposerAttachments'
import { removeSharedItem } from './inbox'
import { issue, shareIssueText } from './copy'
import { needsNewerSharePage, type Batch, type Target } from './model'

export function ShareSheet({
  batch,
  hosts,
  recent,
  close,
  hide,
  pair,
  submit,
  uris
}: {
  batch: Batch
  hosts: Pick<HostCatalogEntry, 'id' | 'name' | 'lastConnected' | 'credentialStatus'>[]
  recent: Target[]
  close: () => void
  hide: () => void
  pair: () => void
  submit: (batch: Batch, target: ShareTarget) => Promise<void>
  uris: Record<string, string>
}) {
  const t = useMobileTranslation()
  const [query, search] = useState('')
  const [expanded, expand] = useState<string[]>(batch.intent?.project ? [batch.intent.project] : [])
  const [picked, pick] = useState<string | undefined>(batch.reselect ? '' : batch.intent?.key)
  const [pickedProject, setPickedProject] = useState(batch.intent?.project)
  const { clients, targets, support, states, versionOf, loading, retryTrees } = useShareTargets(
    hosts,
    recent,
    query.trim() ? ['*'] : pickedProject ? [...expanded, pickedProject] : expanded
  )
  const connections = useMemo(() => projectHomeHostConnections(clients), [clients])
  const lastConnected = useMemo(
    () =>
      Object.fromEntries(
        clients.map(({ hostId, client }) => [hostId, client.getLastConnectedAt()])
      ),
    [clients]
  )
  const calmStates = useCalmHomeHostStates(states, lastConnected, connections)
  const ordered = useMemo(() => sortHostsForDisplay(hosts, calmStates), [hosts, calmStates])
  const { items: displayHosts, freeze } = usePickerOrder(ordered, (host) => host.id, 'interaction')
  const paired = hosts.length > 0
  const updateRequired = support === 'update'
  const online = (id: string) =>
    states[id] === 'connected'
      ? true
      : states[id] === 'disconnected' || states[id] === 'auth-failed'
        ? false
        : undefined
  const computerName = (name: string) =>
    /\b(?:\d{1,3}\.){3}\d{1,3}\b|::|(?:[a-f\d]{1,4}:){3}/i.test(name)
      ? t('bots.settings.computer', 'Computer')
      : name
  const names = hosts.map((h) => computerName(h.name))
  const [items, set] = useState(batch.items)
  const [note, edit] = useState(batch.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState<false | true | 'save'>(false)
  const colors = useMobileColors()
  const row = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const
  const small = { ...type.footnote, color: colors.textSecondary }
  const attempted = useRef(false)
  const [manual, setManual] = useState(false)
  const candidate = selectedTarget(targets, picked)
  const selected =
    candidate && batch.intent && !manual && !canResumeChoice(batch, candidate)
      ? undefined
      : candidate
  useEffect(() => {
    if (selected && selected.projectKey !== pickedProject) {
      setPickedProject(selected.projectKey)
    }
    if (!picked && selected) {
      pick(selectionKey(selected))
    }
    if (
      !attempted.current &&
      batch.intent &&
      selected &&
      picked === batch.intent.key &&
      canResumeChoice(batch, selected) &&
      online(selected.hostId) &&
      !busy &&
      !loading &&
      !needsNewerSharePage(versionOf(selected.hostId), items)
    ) {
      attempted.current = true
      setBusy(true)
      void submit({ ...batch, items, note }, selected).catch(() => {
        pick('')
        fail(true)
        setBusy(false)
      })
    }
  })
  const needsUpdate = selected && needsNewerSharePage(versionOf(selected.hostId), items)
  const removeAt = (index: number) => {
    if (index < 0 || busy) {
      return
    }
    const remaining = items.filter((_, i) => i !== index)
    setBusy(true)
    void removeSharedItem(batch.id, index)
      .then(() => {
        if (!remaining.length) {
          hide()
        } else {
          set(remaining)
        }
      })
      .catch(() => fail('save'))
      .finally(() => setBusy(false))
  }
  const remove = (id: string) => removeAt(items.findIndex((i) => i.key === id))
  const valid = items.filter((i) => !i.error)
  const files = valid.filter((i) => !i.text && i.key)
  return (
    <ShareFrame backgroundColor={colors.sheetSurface}>
      {(compact, short) => (
        <>
          <SheetHeader title={t('incomingShare.title', 'Share to')} onClose={close} />
          <View
            pointerEvents={busy ? 'none' : 'auto'}
            style={{
              flex: 1,
              paddingHorizontal: spacing.lg,
              paddingVertical: compact ? spacing.xs : spacing.lg,
              gap: compact ? spacing.xs : spacing.lg
            }}
          >
            <ScrollView
              style={{ maxHeight: short ? 0 : compact ? '12%' : '32%', flexGrow: 0, flexShrink: 1 }}
              keyboardShouldPersistTaps="handled"
            >
              <MobileNativeChatComposerAttachments
                images={files.flatMap((i) =>
                  i.key && uris[i.key]
                    ? [{ id: i.key, path: i.name ?? 'image', previewUri: uris[i.key] }]
                    : []
                )}
                files={files.flatMap((i) =>
                  i.key && !uris[i.key]
                    ? [
                        {
                          id: i.key,
                          name: i.name ?? 'File',
                          mime: i.mime ?? '',
                          byteLength: i.size ?? 0,
                          path: i.name ?? 'File'
                        }
                      ]
                    : []
                )}
                onRemoveFile={remove}
                onRemoveImage={remove}
                sharing
              />
              {items.map((item) =>
                item.text || item.error ? (
                  <View
                    key={item.key ?? batch.items.indexOf(item)}
                    style={[row, { paddingVertical: spacing.xs }]}
                  >
                    {item.error ? <AlertCircle size={16} color={colors.statusAmberText} /> : null}
                    <Text
                      numberOfLines={item.error ? undefined : 3}
                      style={[
                        item.error ? small : { ...type.body, color: colors.textPrimary },
                        { flex: 1 }
                      ]}
                    >
                      {item.error ? shareIssueText(item.name, issue(item.error, t)) : item.text}
                    </Text>
                    <Pressable
                      hitSlop={10}
                      accessibilityLabel={t('incomingShare.remove', 'Remove')}
                      onPress={() => removeAt(items.indexOf(item))}
                    >
                      <X size={16} color={colors.textPrimary} />
                    </Pressable>
                  </View>
                ) : null
              )}
            </ScrollView>
            {targets.length ? (
              <>
                <SharePicker
                  onInteract={freeze}
                  retryTrees={retryTrees}
                  targets={targets}
                  hosts={displayHosts.map((h) => {
                    const name = computerName(h.name)
                    return {
                      ...h,
                      name:
                        names.indexOf(name) === names.lastIndexOf(name)
                          ? name
                          : `${name} (${hosts.findIndex((host) => host.id === h.id) + 1})`
                    }
                  })}
                  selected={selected}
                  invalid={picked !== undefined && !loading && !query.trim()}
                  pick={(key) => {
                    freeze()
                    attempted.current = true
                    setManual(true)
                    pick(key)
                    fail(false)
                  }}
                  query={query}
                  search={(text) => {
                    freeze()
                    attempted.current = true
                    if (text.trim()) {
                      pick('')
                    }
                    search(text)
                  }}
                  expanded={expanded}
                  toggle={(key) => {
                    freeze()
                    expand((prev) =>
                      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                    )
                  }}
                  online={online}
                  loading={loading}
                />
                {!compact && selected && online(selected.hostId) === false ? (
                  <Text style={small}>
                    {t(
                      'incomingShare.offlineHint',
                      'Saved on this phone. Send after reconnecting.'
                    )}
                  </Text>
                ) : null}
              </>
            ) : (
              <View
                style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.md }}
              >
                <Monitor size={32} color={colors.textSecondary} />
                <Text style={small}>
                  {updateRequired
                    ? t('bots.new.updateDesktopFirst', 'Update APIMes on {{host}} first', {
                        host: displayHosts.map((h) => computerName(h.name)).join(', ')
                      })
                    : paired
                      ? support === 'pending'
                        ? t('session.contentState.connecting', 'Connecting…')
                        : t('bots.chats.none', 'No chats yet')
                      : t(
                          'incomingShare.pairHint',
                          'Add a computer first. Your items are saved here.'
                        )}
                </Text>
              </View>
            )}
            {needsUpdate ? (
              <Text style={small}>
                {t('bots.new.updateDesktopFirst', 'Update APIMes on {{host}} first', {
                  host: computerName(selected.computer)
                })}
              </Text>
            ) : null}
            {error ? (
              <Text style={small}>
                {error === 'save'
                  ? t('incomingShare.saveError', 'Could not save. Try again.')
                  : t(
                      'incomingShare.retryChoice',
                      'Could not open chat. Retry or choose another chat.'
                    )}
              </Text>
            ) : null}
            <View
              style={{
                flexDirection: short ? 'row' : 'column',
                gap: compact ? spacing.xs : spacing.lg,
                alignItems: short ? 'center' : 'stretch'
              }}
            >
              {targets.length ? (
                <View style={short ? { flex: 1 } : undefined}>
                  <ShareNote
                    short={short}
                    value={note}
                    onChangeText={edit}
                    placeholder={t('incomingShare.addNote', 'Add a note (optional)')}
                  />
                </View>
              ) : null}
              <SheetPrimaryButton
                size={short ? 'compact' : 'default'}
                busy={busy}
                disabled={!!needsUpdate || (!valid.length && !note.trim()) || (paired && !selected)}
                label={
                  !paired
                    ? t('incomingShare.connect', 'Add computer')
                    : t('incomingShare.addToDraft', 'Add to draft')
                }
                onPress={() => {
                  if (!paired) {
                    return pair()
                  }
                  if (!selected) {
                    return close()
                  }
                  attempted.current = true
                  setBusy(true)
                  void submit(
                    { ...batch, intent: undefined, reselect: undefined, items, note },
                    selected
                  ).catch(() => {
                    if (selected.bot) {
                      pick('')
                    }
                    fail(true)
                    setBusy(false)
                  })
                }}
              />
            </View>
          </View>
        </>
      )}
    </ShareFrame>
  )
}
