import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useState } from 'react'
import {
  ScrollView,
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
import { ListGroup, ListRow } from '../components/list/ListGroup'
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
  targets,
  paired,
  updateRequired,
  chooseChat,
  online,
  close,
  hide,
  pair,
  submit,
  uris
}: {
  batch: Batch
  targets: Target[]
  paired: boolean
  updateRequired: boolean
  chooseChat: () => void
  online: (id: string) => boolean | undefined
  close: () => void
  hide: () => void
  pair: () => void
  submit: (batch: Batch, target: Target) => Promise<void>
  uris: Record<string, string>
}) {
  const t = useMobileTranslation()
  const [query, search] = useState('')
  const [picked, pick] = useState(targets[0])
  const [items, set] = useState(batch.items)
  const [note, edit] = useState(batch.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState(false)
  const colors = useMobileColors()
  const field = useThemedStyles(composerInputStylesSheet)
  const row = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const
  const small = { ...type.footnote, color: colors.textSecondary }
  const shown = targets.filter((t) =>
    `${t.computer} ${t.title}`.toLowerCase().includes(query.trim().toLowerCase())
  )
  const selected = shown.find((t) => picked && sameChat(t, picked)) ?? shown[0]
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
                placeholder={t('incomingShare.search', 'Search chats or computers')}
                onClear={() => search('')}
              />
              <ScrollView
                keyboardShouldPersistTaps="handled"
                style={{ flex: 1 }}
                contentContainerStyle={{ gap: spacing.lg }}
              >
                {[...new Set(shown.map((t) => t.hostId))].map((id) => {
                  const group = shown.filter((t) => t.hostId === id)
                  const state = online(id)
                  return (
                    <View key={id} style={{ gap: spacing.sm }}>
                      <View style={row}>
                        <Monitor size={16} color={colors.textSecondary} />
                        <Text style={[small, { flex: 1 }]}>{group[0].computer}</Text>
                        {state !== undefined ? (
                          <Text style={small}>
                            {state
                              ? t('incomingShare.online', 'Online')
                              : t('incomingShare.offline', 'Offline')}
                          </Text>
                        ) : null}
                      </View>
                      <ListGroup>
                        {group.map((t) => (
                          <ListRow
                            key={JSON.stringify([t.executionHost, t.worktreeId, t.sessionId])}
                            title={t.title}
                            selected={selected === t}
                            onPress={() => pick(t)}
                          />
                        ))}
                      </ListGroup>
                    </View>
                  )
                })}
              </ScrollView>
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
                  ? t('incomingShare.updateDesktop', 'Update APIMes on your computer first.')
                  : paired
                    ? t('incomingShare.openChat', 'Open a chat to continue sharing.')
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
            disabled={!valid.length || (!!targets.length && !selected)}
            label={
              !paired
                ? t('incomingShare.connect', 'Connect computer')
                : updateRequired
                  ? t('common.done', 'Done')
                  : !targets.length
                    ? t('incomingShare.choose', 'Choose chat')
                    : t('incomingShare.addToDraft', 'Add to draft')
            }
            onPress={() => {
              if (!paired) {
                return pair()
              }
              if (!selected) {
                return updateRequired ? close() : chooseChat()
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
