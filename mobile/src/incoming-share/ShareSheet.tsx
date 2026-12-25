import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useState } from 'react'
import {
  ScrollView,
  SectionList,
  View,
  Text,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Pressable
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { MobileSearchField } from '../components/controls/MobileSearchField'
import { ListRow } from '../components/list/ListGroup'
import { BotFace } from '../bots/BotFace'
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
import { issue } from './copy'
import { sameChat, type Batch, type Target } from './model'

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
  const { targets, support, states } = useShareTargets(hosts, recent)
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
  const shown = targets.filter((t) =>
    `${t.computer} ${t.bot?.name ?? ''} ${t.title}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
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
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.sheetSurface }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <SheetHeader title={t('incomingShare.title', 'Share to')} onClose={close} />
        <View style={{ flex: 1, padding: spacing.lg, gap: spacing.lg }}>
          <ScrollView style={{ maxHeight: '32%', flexGrow: 0 }} keyboardShouldPersistTaps="handled">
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
                    numberOfLines={3}
                    style={[
                      item.error ? small : { ...type.body, color: colors.textPrimary },
                      { flex: 1 }
                    ]}
                  >
                    {item.error
                      ? [item.name, issue(item.error, t)].filter(Boolean).join(' · ')
                      : item.text}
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
                  const subtitle = bot && !item.home ? item.title : undefined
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
                        ) : undefined
                      }
                      selected={selected === item}
                      onPress={() => pick(item)}
                    />
                  )
                }}
              />
              <TextInput
                placeholder={t('incomingShare.addNote', 'Add a note (optional)')}
                maxLength={4096}
                placeholderTextColor={colors.textSecondary}
                value={note}
                onChangeText={edit}
                style={[field.filledField, { color: colors.textPrimary }, type.body]}
              />
              {selected && online(selected.hostId) === false ? (
                <Text style={small}>
                  {t('incomingShare.offlineHint', 'Saved on this phone. Send after reconnecting.')}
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
          {error ? (
            <Text style={small}>{t('incomingShare.saveError', 'Could not save. Try again.')}</Text>
          ) : null}
          <SheetPrimaryButton
            busy={busy}
            disabled={
              !valid.length ||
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
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}
