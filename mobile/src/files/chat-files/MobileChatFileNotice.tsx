import { useState } from 'react'
import { Text, View } from 'react-native'
import {
  chatFileWriterName,
  type ChatFileWords
} from '../../../../src/shared/chat-files/chat-file-words'
import { layout, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { MobileChatFileEditing, MobileChatFileSaveStatus } from './mobile-chat-file-editing'
import { mobileChatFileNoOriginalWords } from './mobile-chat-file-save-label'
import { MobileChatFileCopyDownload } from './MobileChatFileCopyDownload'
import { MobileChatFileNoticeAction } from './MobileChatFileNoticeAction'
import { MobileChatFileCompareSheet } from './MobileChatFileCompareSheet'

/** Why the edits aren't in the chat yet, and what the person can do. */
export function MobileChatFileNotice({
  client,
  path,
  editing,
  shown,
  words,
  readLatest,
  readAgain
}: {
  client: RpcClient | null
  path: string
  editing: MobileChatFileEditing
  shown: { text: string; status: MobileChatFileSaveStatus | null }
  words: ChatFileWords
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
  const sharer = useFileSharer()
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
  const lost = status?.state === 'failed' && status.reason === 'original'
  const choices = {
    saved: [],
    saving: [],
    offline: [],
    // Only its own copy helps once the chat lost the original; this is still tried now and then.
    failed: lost && client && sharer ? [] : [{ label: retry, onPress: run(editing.flush) }],
    conflict: [
      { label: t('files.chatFile.compare', 'Compare'), onPress: () => setComparing(true) },
      useLatest,
      useMine
    ],
    deleted: [
      { label: t('files.chatFile.restoreFile', 'Restore file'), onPress: run(editing.restoreFile) }
    ]
  }
  const actions =
    quiet || !status
      ? [{ label: retry, onPress: readAgain ?? editing.flush }]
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
      {actions.length > 0 ? (
        <View style={styles.actions}>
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
      {lost && client && sharer ? (
        <MobileChatFileCopyDownload
          client={client}
          sharer={sharer}
          path={path}
          text={shown.text}
          words={words}
        />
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
      return status.reason === 'original'
        ? mobileChatFileNoOriginalWords(t)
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
