import { useLayoutEffect } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useDocumentOpener } from '../../platform/document-viewing/document-opener'
import type { DocumentKind } from '../../platform/document-viewing/document-opener-contract'
import { useDocumentShownInApp } from '../../platform/document-viewing/use-document-shown-in-app'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import type { MobileWorktreeFileMedia } from './mobile-file-media'
import { documentOpenFaultCopy } from '../../platform/document-viewing/document-open-fault-copy'
import { fileOpenKey, takeFileTap } from '../preview/file-open-tap'
import { filePreviewStylesSheet } from '../preview/mobile-file-preview-styles'
import { useOpenInOtherApp } from '../attachments/use-open-in-other-app'
import { MobileMediaDownloadProgress } from './MobileMediaDownloadProgress'
import { MobileLoadErrorState, MobileStateButton } from '../../components/feedback/MobileStateView'
import { useNavigation } from 'expo-router'
import { useDocumentOpen } from './use-document-open'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'

type Copy = {
  updateRequired: string
  needsNewerOrca: string
  opening: string
  open: string
}

function useDocumentCopy(kind: DocumentKind): Copy {
  const t = useMobileTranslation()
  return kind === 'pdf'
    ? {
        updateRequired: t('files.pdfPreview.updateRequired', 'Update APIMes Mobile to open PDFs'),
        needsNewerOrca: t('files.pdfPreview.needsNewerOrca', 'Opening PDFs needs a newer version.'),
        opening: t('files.pdfPreview.opening', 'Opening PDF...'),
        open: t('files.pdfPreview.open', 'Open PDF')
      }
    : {
        updateRequired: t(
          'files.documentPreview.updateRequired',
          'Update APIMes Mobile to open Office documents'
        ),
        needsNewerOrca: t(
          'files.documentPreview.needsNewerOrca',
          'Opening Office documents needs a newer version.'
        ),
        opening: t('files.documentPreview.opening', 'Opening document...'),
        open: t('files.documentPreview.open', 'Open document')
      }
}

// The shell downloads the file and shows it in Quick Look (iOS), or on Android in its own PDF viewer or the installed Office app.
export function MobileDocumentPreview({
  media,
  kind,
  leave
}: {
  /** A workspace file, or a chat attachment in the host's attachment store. */
  media: Pick<MobileWorktreeFileMedia, 'worktreeId' | 'relativePath'> | { attachmentPath: string }
  kind: DocumentKind
  /** Goes back once the document is showing. Only then does the tap that opened this page open the document. */
  leave?: () => void
}) {
  const styles = useThemedStyles(filePreviewStylesSheet)
  const colors = useMobileColors()
  const copy = useDocumentCopy(kind)
  const t = useMobileTranslation()
  const opener = useDocumentOpener(kind)
  const navigation = useNavigation()
  // Open only for a tap: this also mounts on hidden screens and after reconnects, where a viewer must not appear.
  const { state, open, openElsewhere } = useDocumentOpen({
    kind,
    opener,
    file:
      'attachmentPath' in media
        ? { attachmentPath: media.attachmentPath }
        : { worktreeId: media.worktreeId, relativePath: media.relativePath },
    onOpened: () => {
      if (leave && navigation.isFocused()) {
        // Where leaving closes the phone's own screen, its PDF viewer would close with it.
        void (navigation.canGoBack() ? Promise.resolve() : (opener?.closed() ?? Promise.resolve()))
          .catch(() => undefined)
          .then(leave)
      }
    }
  })
  const tapKey = fileOpenKey(
    'attachmentPath' in media ? { absolutePath: media.attachmentPath } : media
  )
  useLayoutEffect(() => {
    // A card's failed open comes here to be read, not tried again.
    if (leave && opener && takeFileTap(tapKey) && state.status === 'idle') {
      open()
    }
  })
  const inApp = useDocumentShownInApp(kind, opener)
  if (!opener) {
    return (
      <View style={styles.state}>
        <Text style={styles.stateText}>{copy.updateRequired}</Text>
      </View>
    )
  }
  if (state.status === 'failed' && state.hostOutdated) {
    return <HostUpdateNotice variant="screen" feature={copy.needsNewerOrca} />
  }
  if (state.status === 'failed') {
    const retry = state.retryable ? open : null
    const footnote = state.fault ? documentOpenFaultCopy(state.fault, t) : null
    if (inApp && opener.asksElsewhere && retry) {
      return (
        <MobileLoadErrorState
          error={state.message}
          footnote={footnote}
          action={{ label: t('chat.botFile.openWith', 'Open with…'), onPress: openElsewhere }}
          secondaryAction={{ label: t('common.retry', 'Retry'), onPress: retry }}
        />
      )
    }
    return 'attachmentPath' in media && retry ? (
      <AttachmentOpenFailed
        path={media.attachmentPath}
        message={state.message}
        footnote={footnote}
        onRetry={retry}
      />
    ) : (
      <MobileLoadErrorState error={state.message} footnote={footnote} onRetry={retry} />
    )
  }
  if (state.status === 'opening') {
    return (
      <View style={styles.state}>
        <ActivityIndicator color={colors.textSecondary} />
        <Text style={styles.stateText}>{copy.opening}</Text>
      </View>
    )
  }
  return (
    <View style={styles.state}>
      <MobileStateButton label={copy.open} onPress={open} />
    </View>
  )
}

function AttachmentOpenFailed({
  path,
  message,
  footnote,
  onRetry
}: {
  path: string
  message: string
  footnote: string | null
  onRetry: () => void
}) {
  const t = useMobileTranslation()
  const { progress, problem, cancel, start } = useOpenInOtherApp(path)
  if (progress) {
    return (
      <MobileMediaDownloadProgress
        bytes={progress.bytes}
        total={progress.total}
        loadingLabel={t('chat.botFile.starting', 'Starting download…')}
        onCancel={cancel}
      />
    )
  }
  const retry = { label: t('common.retry', 'Retry'), onPress: onRetry }
  return (
    <MobileLoadErrorState
      error={problem ?? message}
      footnote={footnote}
      action={start ? { label: t('chat.botFile.openWith', 'Open with…'), onPress: start } : retry}
      secondaryAction={start ? retry : null}
    />
  )
}
