import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  chatFileUntouchedBy,
  newChatFileAttempts,
  sendChatFileAttempt
} from '../../../../src/shared/chat-files/chat-file-attempt'
import {
  isChatFileNoOriginalError,
  isChatFileNotRestorableError,
  type ChatFileSettledResult,
  type ChatFileVersion
} from '../../../../src/shared/chat-files/chat-file-edit'
import { errorMessage } from '../../../../src/shared/errors/error-message'
import {
  chatFileVersionWords,
  type ChatFileWords
} from '../../../../src/shared/native-chat/chat-files/chat-file-words'
import { chatFileBaseName } from '../../../../src/shared/native-chat/attachments/chat-file-name'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { MobileLoadErrorState, MobileStateView } from '../../components/feedback/MobileStateView'
import { ListGroup } from '../../components/list/ListGroup'
import { MobileMarkdown } from '../../components/markdown/MobileMarkdown'
import { MOBILE_MARKDOWN_DOCUMENT_SCALE } from '../../components/markdown/mobile-markdown-styles'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { codeFontFamily } from '../../theme/mobile-code-font'
import { layout, pressedStyle, spacing, typography } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { mobileChatAttachmentPreviewKind } from '../attachments/mobile-chat-attachment-document-read'
import { withFrontMatterAsCode } from '../markdown/mobile-markdown-front-matter'
import {
  listMobileChatFileVersions,
  mobileChatFileEraOf,
  readMobileChatFileVersion,
  restoreMobileChatFileVersion
} from './mobile-chat-file-client'
import { noteMobileChatFileVersions } from './mobile-chat-file-edits'
import { mobileChatFileNoOriginalWords } from './mobile-chat-file-save-label'

/** Longer than this, a version is drawn only in part: the sheet is for telling versions apart. */
const VIEW_MAX_CHARS = 200_000

type Props = {
  client: RpcClient
  path: string
  words: ChatFileWords
}

/** Every text the chat's file has held, to look at or put back. */
export function MobileChatFileVersionsSheet({
  visible,
  onClose,
  ...props
}: Props & { visible: boolean; onClose: () => void }): React.JSX.Element {
  return (
    <BottomDrawer visible={visible} onClose={onClose} contentScrollable dragContentToDismiss>
      {visible ? <Versions {...props} onClose={onClose} /> : null}
    </BottomDrawer>
  )
}

type Viewed = { version: ChatFileVersion; text: string | null }

function Versions({
  client,
  path,
  words,
  onClose
}: Props & { onClose: () => void }): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const { t } = words
  const [round, setRound] = useState(0)
  const [listed, setListed] = useState<ChatFileVersion[] | 'failed' | null>(null)
  const [viewed, setViewed] = useState<Viewed | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    listMobileChatFileVersions(client, path).then(
      (versions) => {
        noteMobileChatFileVersions(path, versions)
        if (live) {
          setListed(versions)
        }
      },
      () => live && setListed((shown) => (Array.isArray(shown) ? shown : 'failed'))
    )
    return () => {
      live = false
    }
  }, [client, path, round])
  useEffect(() => {
    if (!viewed || viewed.text !== null) {
      return
    }
    const reading = new AbortController()
    readMobileChatFileVersion(client, path, viewed.version.revision, reading.signal).then(
      (bytes) =>
        !reading.signal.aborted &&
        setViewed({ ...viewed, text: new TextDecoder().decode(bytes).slice(0, VIEW_MAX_CHARS) }),
      () => {
        if (!reading.signal.aborted) {
          setViewed(null)
          setNote(t('chat.botFile.openFailed', "Couldn't open the file"))
        }
      }
    )
    return () => reading.abort()
  }, [client, path, t, viewed])
  const [attempts] = useState(newChatFileAttempts)
  const restore = async (version: ChatFileVersion): Promise<void> => {
    const newest = Array.isArray(listed) ? listed[0] : undefined
    setBusy(true)
    setNote(null)
    try {
      const restored = await sendChatFileAttempt<ChatFileSettledResult>(
        attempts,
        (attempt) =>
          restoreMobileChatFileVersion(
            client,
            path,
            version.revision,
            attempt,
            newest?.current ? { revision: newest.revision } : undefined
          ),
        { untouched: chatFileUntouchedBy, era: mobileChatFileEraOf(path) }
      )
      setNote(
        restored.status === 'saved'
          ? t('chat.botFile.restored', 'Restored. You can undo this in version history.')
          : t(
              'chat.botFile.changedMeanwhile',
              'Someone just changed this file. Check the new version first.'
            )
      )
      setViewed(null)
      setRound((value) => value + 1)
    } catch (error) {
      if (isChatFileNoOriginalError(errorMessage(error))) {
        // The empty list then says why.
        setViewed(null)
        setRound((value) => value + 1)
      } else {
        setNote(
          isChatFileNotRestorableError(errorMessage(error))
            ? t(
                'chat.botFile.unrestorable',
                'The disk of the chat’s computer can’t put a deleted file back safely, so nothing changed. Its versions are still here.'
              )
            : t('chat.botFile.restoreFailed', 'Couldn’t restore it. Try again when connected.')
        )
      }
    } finally {
      setBusy(false)
    }
  }
  const kind = mobileChatAttachmentPreviewKind(path)
  const readable = kind === 'markdown' || kind === 'text' || kind === 'html' || kind === 'csv'
  const name = chatFileBaseName(path)
  if (viewed) {
    const { title, detail } = chatFileVersionWords(viewed.version, words)
    return (
      <>
        <SheetHeader
          title={title}
          subtitle={detail}
          onBack={{ label: t('common.back', 'Back'), onPress: () => setViewed(null) }}
          trailing={{
            label: t('chat.botFile.restore', 'Restore'),
            onPress: () => void restore(viewed.version),
            busy,
            disabled: busy
          }}
        />
        <View style={styles.page}>
          {viewed.text === null ? (
            <MobileStateView
              loading
              title={t('chat.attachmentPreview.loading', 'Loading attachment…')}
            />
          ) : kind === 'markdown' ? (
            <MobileMarkdown
              content={withFrontMatterAsCode(viewed.text)}
              textScale={MOBILE_MARKDOWN_DOCUMENT_SCALE}
            />
          ) : (
            <Text style={styles.source} selectable>
              {viewed.text}
            </Text>
          )}
        </View>
      </>
    )
  }
  return (
    <>
      <SheetHeader
        title={t('chat.botFile.versions', 'Version history')}
        subtitle={name}
        onClose={onClose}
      />
      {note ? (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {listed === null ? (
        <MobileStateView loading title={t('common.loading', 'Loading…')} />
      ) : listed === 'failed' ? (
        <MobileLoadErrorState
          error={t('chat.botFile.versionsFailed', 'Couldn’t load the versions.')}
          onRetry={() => {
            setListed(null)
            setRound((value) => value + 1)
          }}
        />
      ) : listed.length === 0 ? (
        <Text style={styles.note}>{mobileChatFileNoOriginalWords(t)}</Text>
      ) : (
        <ListGroup style={styles.list}>
          {listed.map((version) => {
            const { title, detail } = chatFileVersionWords(version, words)
            const action = (label: string, run: () => void): React.JSX.Element => (
              <Pressable
                style={({ pressed }) => [styles.action, pressed && pressedStyle]}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`${label}: ${title}, ${detail}`}
                onPress={run}
              >
                <Text style={styles.actionText}>{label}</Text>
              </Pressable>
            )
            return (
              <View key={version.revision} style={styles.row}>
                <View style={styles.words}>
                  <Text style={styles.title} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={styles.detail} numberOfLines={1}>
                    {detail}
                  </Text>
                </View>
                {!version.current && readable
                  ? action(t('chat.botFile.view', 'View'), () => {
                      setNote(null)
                      setViewed({ version, text: null })
                    })
                  : null}
                {version.current
                  ? null
                  : action(t('chat.botFile.restore', 'Restore'), () => void restore(version))}
              </View>
            )
          })}
        </ListGroup>
      )}
    </>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  list: { marginTop: spacing.lg },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.textPrimary, fontSize: 15 },
  detail: { color: colors.textMuted, fontSize: typography.metaSize },
  action: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  actionText: { color: colors.accentBlue, fontSize: typography.bodySize, fontWeight: '500' },
  note: {
    color: colors.textSecondary,
    fontSize: typography.metaSize,
    textAlign: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm
  },
  page: { paddingHorizontal: layout.screenInset, paddingVertical: spacing.lg },
  source: { color: colors.textPrimary, fontFamily: codeFontFamily, fontSize: 13, lineHeight: 19 }
}))
