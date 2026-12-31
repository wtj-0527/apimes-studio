import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  chatFileWriterName,
  type ChatFileWords
} from '../../../../src/shared/chat-files/chat-file-words'
import {
  feedback,
  hitTarget,
  layout,
  pressedStyle,
  radii,
  spacing,
  typography
} from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import type { MobileChatFileEditing, MobileChatFileSaveStatus } from './mobile-chat-file-editing'
import { MobileChatFileCompareSheet } from './MobileChatFileCompareSheet'

/** The save's one or two words for the bar over the file; null when there is nothing to say. */
export function mobileChatFileSaveLabel(
  shown: { unsaved: boolean; status: MobileChatFileSaveStatus | null } | null,
  words: ChatFileWords
): string | null {
  const { t } = words
  const status = shown?.status
  if (status?.state === 'saving') {
    return t('files.chatFile.saving', 'Saving…')
  }
  if (status?.state !== 'saved') {
    return status ? t('files.chatFile.notSaved', 'Not saved') : null
  }
  const who = status.merged && chatFileWriterName(status.merged, words)
  return who && 'name' in who
    ? t('files.chatFile.merged', 'Merged with {{name}}’s changes', { name: who.name })
    : t('files.chatFile.saved', 'Saved')
}

/** Why the edits aren't in the chat yet, and what the person can do. */
export function MobileChatFileNotice({
  editing,
  shown,
  words,
  readLatest
}: {
  editing: MobileChatFileEditing
  shown: { text: string; status: MobileChatFileSaveStatus | null }
  words: ChatFileWords
  readLatest: () => Promise<string>
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  const { t } = words
  const [busy, setBusy] = useState(false)
  const [notKept, setNotKept] = useState(false)
  const [comparing, setComparing] = useState(false)
  const { status } = shown
  if (!status || status.state === 'saved' || (status.state === 'saving' && !busy)) {
    return null
  }
  const run = (work: () => Promise<unknown>) => (): void => {
    setBusy(true)
    setNotKept(false)
    setComparing(false)
    void work().finally(() => setBusy(false))
  }
  const useLatest = {
    label: t('files.chatFile.useLatest', 'Use latest'),
    onPress: run(async () => setNotKept((await editing.takeLatest(readLatest)) === 'failed'))
  }
  const useMine = {
    label: t('files.chatFile.useMine', 'Use mine'),
    onPress: run(editing.saveMine)
  }
  const actions = {
    saving: [],
    offline: [],
    failed: [{ label: t('files.chatFile.retry', 'Try again'), onPress: run(editing.flush) }],
    conflict: [
      { label: t('files.chatFile.compare', 'Compare'), onPress: () => setComparing(true) },
      useLatest,
      useMine
    ],
    deleted: [{ ...useMine, label: t('files.chatFile.restoreFile', 'Restore file') }]
  }[status.state]
  return (
    <View style={styles.bar}>
      <Text style={styles.message} accessibilityLiveRegion="polite">
        {notKept
          ? t(
              'files.chatFile.notKept',
              'Your version couldn’t be kept, so nothing changed. Try again.'
            )
          : noticeWords(status, words)}
      </Text>
      {actions.length > 0 ? (
        <View style={styles.actions}>
          {actions.map(({ label, onPress }) => (
            <Pressable
              key={label}
              style={({ pressed }) => [
                styles.action,
                pressed && pressedStyle,
                busy && { opacity: feedback.disabledOpacity }
              ]}
              disabled={busy}
              accessibilityRole="button"
              onPress={onPress}
            >
              <Text style={styles.actionText}>{label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <MobileChatFileCompareSheet
        visible={comparing}
        mine={shown.text}
        words={words}
        readLatest={readLatest}
        actions={[useLatest, useMine]}
        onClose={() => setComparing(false)}
      />
    </View>
  )
}

function noticeWords(status: MobileChatFileSaveStatus, words: ChatFileWords): string {
  const { t } = words
  switch (status.state) {
    case 'saving':
    case 'saved':
      return t('files.chatFile.saving', 'Saving…')
    case 'offline':
      return t(
        'files.chatFile.offline',
        'You’re offline. Your changes are kept on this phone and will save when you reconnect.'
      )
    case 'deleted':
      return t(
        'files.chatFile.deleted',
        'The file in this chat was deleted. Your changes are still here.'
      )
    case 'conflict': {
      const who = chatFileWriterName(status.by, words)
      return who && 'name' in who
        ? t(
            'files.chatFile.conflict',
            '{{name}} also edited this file, and some changes overlap with yours.',
            { name: who.name }
          )
        : t(
            'files.chatFile.conflictUnknown',
            'This file was changed elsewhere, and some changes overlap with yours.'
          )
    }
    case 'failed':
      return status.reason === 'disk'
        ? t('files.chatFile.failedDisk', 'Couldn’t save: the disk is full.')
        : status.reason === 'access'
          ? t('files.chatFile.failedAccess', 'Couldn’t save: no permission to write.')
          : t('files.chatFile.failed', 'Couldn’t save.')
  }
}

const stylesSheet = themedStyleSheet((colors) => ({
  bar: {
    gap: spacing.sm,
    paddingHorizontal: layout.screenInset,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  message: { color: colors.textPrimary, fontSize: typography.bodySize, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: {
    minHeight: hitTarget,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.control,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase
  },
  actionText: { color: colors.textPrimary, fontSize: typography.bodySize, fontWeight: '500' }
}))
