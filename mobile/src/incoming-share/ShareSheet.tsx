import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useRef, useState } from 'react'
import { ScrollView, SectionList, View, Text, TextInput, Pressable } from 'react-native'
import { ShareFrame } from './ShareFrame'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { projectLine } from './share-projects'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { MobileSearchField } from '../components/controls/MobileSearchField'
import { ListRow } from '../components/list/ListGroup'
import { BOT_LANE, BotFace } from '../bots/BotFace'
import { MobileBotAvatar } from '../bots/MobileBotAvatar'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { useShareTargets } from './use-share-targets'
import type { ShareHost } from './share-status'
import { targetKey, type ShareTarget } from './share-targets'
import { Monitor, X, AlertCircle } from '../components/icons/app-icons'
import { composerInputStylesSheet } from '../components/composer-input/composer-input-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../theme/themed-styles'
import { type, spacing } from '../theme/mobile-theme'
import { MobileNativeChatComposerAttachments } from '../session/native-chat/composer/attachments/MobileNativeChatComposerAttachments'
import { removeSharedItem } from './inbox'
import { issue, shareIssueText } from './copy'
import { needsNewerSharePage, sameChat, type Batch, type Target } from './model'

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
  hosts: ShareHost[]
  recent: Target[]
  close: () => void
  hide: () => void
  pair: () => void
  submit: (batch: Batch, target: ShareTarget) => Promise<void>
  uris: Record<string, string>
}) {
  const t = useMobileTranslation()
  const { targets, support, states, versionOf } = useShareTargets(hosts, recent)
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
  const [query, search] = useState('')
  const [picked, pick] = useState<ShareTarget>()
  const [items, set] = useState(batch.items)
  const [note, edit] = useState(batch.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState(false)
  const colors = useMobileColors()
  const field = useThemedStyles(composerInputStylesSheet)
  const row = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const
  const small = { ...type.footnote, color: colors.textSecondary }
  const list = useRef<SectionList<ShareTarget, { key: string; data: ShareTarget[] }>>(null)
  const worker = t('bots.chats.untitledWorker', 'Worker')
  const term = query.trim().toLowerCase()
  const shown = targets.filter((item) =>
    term
      ? [item.computer, item.bot?.name, item.title, projectLine(item, worker), item.workspaceName]
          .join(' ')
          .toLowerCase()
          .includes(term)
      : !item.workerOf
  )
  const groups = new Map<string, ShareTarget[]>()
  for (const target of shown) {
    const rows = groups.get(target.hostId) ?? []
    rows.push(target)
    groups.set(target.hostId, rows)
  }
  if (!query.trim()) {
    for (const host of hosts) {
      if (!groups.has(host.id) && online(host.id) === undefined) {
        groups.set(host.id, [])
      }
    }
  }
  const match = shown.find((target) => picked && sameChat(target, picked))
  const selected = match ?? (picked && !query.trim() ? undefined : shown[0])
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
      .catch(() => fail(true))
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
                      <X size={16} color={colors.textSecondary} />
                    </Pressable>
                  </View>
                ) : null
              )}
            </ScrollView>
            {targets.length ? (
              <>
                <MobileSearchField
                  value={query}
                  onChangeText={search}
                  placeholder={t('incomingShare.search', 'Search bots, chats or computers')}
                  onClear={() => search('')}
                />
                <SectionList
                  ref={list}
                  onScrollToIndexFailed={() => {}}
                  onLayout={() => {
                    if (compact && selected) {
                      const data = groups.get(selected.hostId)
                      if (data) {
                        list.current?.scrollToLocation({
                          sectionIndex: [...groups.keys()].indexOf(selected.hostId),
                          itemIndex: data.indexOf(selected) + 1,
                          viewPosition: 0.5,
                          animated: false
                        })
                      }
                    }
                  }}
                  keyboardShouldPersistTaps="handled"
                  style={{ flex: 1 }}
                  initialNumToRender={12}
                  maxToRenderPerBatch={12}
                  stickySectionHeadersEnabled={false}
                  sections={[...groups].map(([key, data]) => ({ key, data }))}
                  keyExtractor={targetKey}
                  renderSectionHeader={({ section }) => {
                    const state = online(section.key)
                    return (
                      <View style={[row, { paddingVertical: spacing.sm }]}>
                        <Monitor size={16} color={colors.textSecondary} />
                        <Text numberOfLines={1} style={[small, { flex: 1 }]}>
                          {computerName(
                            section.data[0]?.computer ??
                              hosts.find((h) => h.id === section.key)?.name ??
                              ''
                          )}
                        </Text>
                        <Text style={small}>
                          {state === undefined
                            ? t('session.contentState.connecting', 'Connecting…')
                            : state
                              ? t('incomingShare.online', 'Online')
                              : t('incomingShare.offline', 'Offline')}
                        </Text>
                      </View>
                    )
                  }}
                  renderItem={({ item }) => {
                    const bot = item.bot
                    const subtitle = bot
                      ? item.home
                        ? undefined
                        : item.title
                      : projectLine(item, worker) || undefined
                    return (
                      <ListRow
                        title={bot?.name ?? item.title}
                        subtitle={
                          item.offline && online(item.hostId)
                            ? [subtitle, t('incomingShare.offline', 'Offline')]
                                .filter(Boolean)
                                .join(' · ')
                            : subtitle
                        }
                        subtitleLines={1}
                        leading={
                          bot ? (
                            <BotFace size="row" state="idle">
                              {(size) => (
                                <MobileBotAvatar
                                  avatar={mobileBotAvatarSource(bot, item.computerKey)}
                                  size={size}
                                  circular
                                />
                              )}
                            </BotFace>
                          ) : (
                            <View style={{ width: BOT_LANE, alignItems: 'center' }}>
                              {item.agentType ? (
                                <MobileAgentIcon agentId={item.agentType} size={20} />
                              ) : null}
                            </View>
                          )
                        }
                        selected={selected === item}
                        onPress={() => pick(item)}
                      />
                    )
                  }}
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
                        host: hosts.map((h) => computerName(h.name)).join(', ')
                      })
                    : paired
                      ? support === 'pending'
                        ? t('session.contentState.connecting', 'Connecting…')
                        : t('bots.chats.none', 'No chats yet')
                      : t(
                          'incomingShare.pairHint',
                          'Connect a computer first. Your items are saved here.'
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
                {t('incomingShare.saveError', 'Could not save. Try again.')}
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
                  <TextInput
                    placeholder={t('incomingShare.addNote', 'Add a note (optional)')}
                    maxLength={4096}
                    placeholderTextColor={colors.textSecondary}
                    value={note}
                    onChangeText={edit}
                    style={[field.filledField, { color: colors.textPrimary }, type.body]}
                  />
                </View>
              ) : null}
              <SheetPrimaryButton
                size={short ? 'compact' : 'default'}
                busy={busy}
                disabled={
                  !!needsUpdate ||
                  (!valid.length && !note.trim()) ||
                  (!!targets.length &&
                    (!selected ||
                      (!selected.sessionId &&
                        (online(selected.hostId) !== true || !!selected.offline))))
                }
                label={
                  !paired
                    ? t('incomingShare.connect', 'Connect computer')
                    : !targets.length
                      ? t('common.done', 'Done')
                      : t('incomingShare.addToDraft', 'Add to draft')
                }
                onPress={() => {
                  if (!paired) {
                    return pair()
                  }
                  if (!selected) {
                    return close()
                  }
                  setBusy(true)
                  void submit({ ...batch, items, note }, selected).catch(() => {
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
