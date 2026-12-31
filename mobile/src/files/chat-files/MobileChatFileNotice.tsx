import { useState } from 'react'
import { Text, View } from 'react-native'
import {
  chatFileWriterName,
  type ChatFileWords
} from '../../../../src/shared/native-chat/chat-files/chat-file-words'
import { layout, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import {
  isOriginalLost,
  type MobileChatFileEditing,
  type MobileChatFileSaveStatus
} from './mobile-chat-file-editing'
import type { MobileChatFileCopy } from './use-mobile-chat-file-copy'
import { mobileChatFileOriginalLostWords } from './mobile-chat-file-save-label'
import { MobileChatFileNoticeAction } from './MobileChatFileNoticeAction'
import { MobileChatFileCompareSheet } from './MobileChatFileCompareSheet'

/** Why the edits aren't in the chat yet, and what the person can do. */
export function MobileChatFileNotice({
  editing,
  shown,
  words,
  copy,
  copyText,
  readLatest,
  readAgain
}: {
  editing: MobileChatFileEditing
  shown: { text: string; status: MobileChatFileSaveStatus | null }
  words: ChatFileWords
  copy: MobileChatFileCopy
  /** The clipboard, which works without the chat's computer. */
  copyText: { label: string; onPress: () => void }
  readLatest: () => Promise<string>
  /** Set while the file itself couldn't be read, so these edits are all there is to see. */
  readAgain: (() => void) | null
}): React.JSX.Element | null {
  const styles = useThemedStyles(stylesSheet)
  const { t } = words
  const [busy, setBusy] = useState(false)
  const [notKept, setNotKept] = useState(false)
  const [comparing, setComparing] = useState(false)
  const { status } = shown
  const quiet = !status || status.state === 'saved' || (status.state === 'saving' && !busy)
  if (quiet && !readAgain) {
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
  const retry = t('files.chatFile.retry', 'Try again')
  const unrestorable = status?.state === 'deleted' && status.unrestorable === true
  const downloads = (isOriginalLost(status) || unrestorable) && copy.sharer !== null
  const choices = {
    saved: [],
    saving: [],
    offline: [copyText],
    // Only its own copy helps once the chat lost the original; this is still tried now and then.
    failed: downloads ? [copyText] : [{ label: retry, onPress: run(editing.flush) }, copyText],
    conflict: [
      { label: t('files.chatFile.compare', 'Compare'), onPress: () => setComparing(true) },
      useLatest,
      useMine
    ],
    deleted: unrestorable
      ? [copyText]
      : [
          {
            label: t('files.chatFile.restoreFile', 'Restore file'),
            onPress: run(editing.restoreFile)
          },
          copyText
        ]
  }
  const actions =
    quiet || !status
      ? [{ label: retry, onPress: readAgain ?? editing.flush }, copyText]
      : choices[status.state]
  return (
    <View style={styles.bar}>
      <Text style={styles.message} accessibilityLiveRegion="polite">
        {notKept
          ? t(
              'files.chatFile.notKept',
              'Your version couldn’t be kept, so nothing changed. Try again.'
            )
          : quiet || !status
            ? t(
                'files.chatFile.unread',
                'This file couldn’t be opened. These are your changes, kept on this phone.'
              )
            : noticeWords(status, words)}
      </Text>
      {downloads || actions.length > 0 ? (
        <View style={styles.actions}>
          {downloads ? (
            <MobileChatFileNoticeAction
              primary
              label={t('files.chatFile.downloadCopy', 'Download a copy')}
              disabled={copy.copy.state === 'storing'}
              onPress={() => void copy.download(shown.text)}
            />
          ) : null}
          {actions.map(({ label, onPress }) => (
            <MobileChatFileNoticeAction
              key={label}
              label={label}
              disabled={busy}
              onPress={onPress}
            />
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
      return status.unrestorable
        ? t(
            'files.chatFile.unrestorable',
            'The file in this chat was deleted, and the disk of the chat’s computer can’t put it back safely. A downloaded copy includes your changes.'
          )
        : t(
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
      return status.reason === 'original'
        ? mobileChatFileOriginalLostWords(t)
        : status.reason === 'disk'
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
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }
}))
