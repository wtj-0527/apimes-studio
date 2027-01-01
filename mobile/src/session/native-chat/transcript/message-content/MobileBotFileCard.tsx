import { createElement, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { X } from '../../../../components/icons/app-icons'
import { attachmentKind } from '../../../../files/attachments/attachment-download'
import { mobileFileTypeIcon } from '../../../../files/attachments/mobile-file-type-icon'
import { useDocumentCardOpen } from '../../../../files/attachments/use-document-card-open'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useMobileNativeChatOpenFile } from '../../links/mobile-native-chat-open-file-context'
import { stylesSheet } from './mobile-bot-file-card-styles'
import {
  MobileChatFileNameLines,
  MobileChatFileProgress,
  MobileChatFileTools
} from './MobileChatFileCardParts'
import { MobileChatFileSheets } from './MobileChatFileSheets'
import { MobileInlineAudio } from './MobileInlineAudio'
import { MobileInlineVideo } from './MobileInlineVideo'
import { useMobileChatFileCard, type MobileChatFileCardControls } from './use-mobile-chat-file-card'

/** One of a chat's files, as desktop draws it: a video or recording plays in place, the rest opens. */
export function MobileBotFileCard({
  path,
  sentTo
}: {
  path: string
  /** The app a bot sent it on to, whose copy an edit here leaves as it was. */
  sentTo?: string | undefined
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const controls = useMobileChatFileCard(path)
  return (
    <View style={styles.outer}>
      <CardBody key={controls.revision} path={path} controls={controls} />
      {sentTo && controls.revision > 0 ? (
        <Text style={styles.note}>
          {t('chat.botFile.external', 'The copy sent to {{app}} won’t change.', { app: sentTo })}
        </Text>
      ) : null}
      <MobileChatFileSheets path={path} controls={controls} />
    </View>
  )
}

function CardBody({
  path,
  controls
}: {
  path: string
  controls: MobileChatFileCardControls
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { client } = controls
  const openFile = useMobileNativeChatOpenFile()
  const kind = attachmentKind(path)
  const documentKind = kind === 'pdf' || kind === 'office' ? kind : null
  const doc = useDocumentCardOpen(path, documentKind, openFile)
  // A saved copy that another app will show needs no second download.
  const preview = doc
    ? ((doc.inApp ? null : controls.saved?.open) ?? doc.open)
    : openFile && kind !== 'download'
      ? () => openFile(path)
      : null
  const [problem, setProblem] = useState<string | null>(null)
  if (problem) {
    return (
      <View>
        <FileCard controls={controls} preview={null} />
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {problem}
        </Text>
        <Pressable
          style={({ pressed }) => [styles.retry, pressed && pressedStyle]}
          accessibilityRole="button"
          onPress={() => setProblem(null)}
        >
          <Text style={styles.openText}>{t('common.retry', 'Retry')}</Text>
        </Pressable>
      </View>
    )
  }
  if (client && kind === 'video') {
    return (
      <MobileInlineVideo
        client={client}
        path={path}
        revision={controls.revision}
        caption={controls.news ?? controls.size}
        captionTransfer={controls.transfer}
        tools={controls.tools}
        onEnlarge={preview ?? undefined}
        onProblem={setProblem}
      />
    )
  }
  if (client && kind === 'audio') {
    return (
      <MobileInlineAudio client={client} path={path} controls={controls} onProblem={setProblem} />
    )
  }
  const opening = doc?.opening
    ? {
        transfer: null,
        news:
          kind === 'pdf'
            ? t('files.pdfPreview.opening', 'Opening PDF...')
            : t('files.documentPreview.opening', 'Opening document...'),
        tools: [{ Icon: X, label: t('common.cancel', 'Cancel'), run: doc.cancel }]
      }
    : null
  return <FileCard controls={opening ? { ...controls, ...opening } : controls} preview={preview} />
}

/** Type icon, name, what's new or the size, then ⋯. Pressing it anywhere else opens the file. */
function FileCard({
  controls,
  preview
}: {
  controls: MobileChatFileCardControls
  /** Shows the file, here or in the phone's viewer; null when only another app can. */
  preview: (() => void) | null
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { name, running, paused, failed, saved } = controls
  const open =
    preview ?? (running ? null : saved ? (saved.open ?? saved.openFolder) : controls.saveAndOpen)
  return (
    <View
      testID="bot-file-card"
      style={[styles.card, failed && { borderColor: colors.statusRed }]}
      accessibilityState={{ busy: running && !paused }}
    >
      <View style={styles.row}>
        <Pressable
          testID="bot-file-open"
          style={({ pressed }) => [styles.body, pressed && open && pressedStyle]}
          disabled={!open}
          accessibilityRole="button"
          accessibilityLabel={`${saved && !saved.open && !preview ? saved.folderLabel : t('chat.botFile.open', 'Open')}: ${name}`}
          onPress={open ?? undefined}
        >
          <View style={styles.icon}>
            {createElement(mobileFileTypeIcon(name), {
              size: 18,
              color: colors.textSecondary,
              strokeWidth: 2
            })}
          </View>
          <MobileChatFileNameLines
            controls={controls}
            fallback={
              controls.outdated && !preview
                ? t('chat.botFile.needsUpdate', 'Update the app to save files')
                : controls.size
            }
          />
        </Pressable>
        <MobileChatFileTools tools={controls.tools} name={name} />
      </View>
      <MobileChatFileProgress controls={controls} />
    </View>
  )
}
