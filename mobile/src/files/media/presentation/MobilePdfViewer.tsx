import { createElement, useState, useSyncExternalStore } from 'react'
import { Modal, Text, View } from 'react-native'
import { presentPdf } from '../../../../modules/apimes-mobile-web-shell/src/index'
import { pdfPagesView } from '../../../../modules/apimes-mobile-web-shell/src/pdf-viewer'
import { splitChatFileName } from '../../../../../src/shared/native-chat/attachments/chat-file-name'
import { Check, ChevronLeft, Download, ExternalLink } from '../../../components/icons/app-icons'
import { MobileLoadErrorState } from '../../../components/feedback/MobileStateView'
import { TransientToast, useTransientToast } from '../../../components/feedback/TransientToast'
import { launchFailureType, traceTransfer } from '../../../diagnostics/transfer-failures'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { useWindowSafeAreaInsets } from '../../../layout/side-safe-area'
import { readShellRefusalCode } from '../../../mobile-web-shell/host-bridge/bridge-host-errors'
import {
  closeShownPdf,
  markShownPdfSaved,
  readShownPdf,
  subscribeShownPdf,
  type ShownPdf
} from '../../../platform/document-viewing/shown-pdf'
import { downloadKey } from '../../../platform/downloads/download-file'
import { rememberDownload } from '../../../platform/downloads/download-results'
import { saveAndroidAttachment } from '../../../platform/file-sharing/save-android-attachment'
import { radii, spacing, typography } from '../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'
import { ViewerButton } from './ViewerButton'

// The pill's height and its gaps, kept clear under the last page.
const POSITION_SPACE = 28 + 2 * spacing.md

/** Android's in-app PDF viewer, over whatever screen asked for it. */
export function PdfViewerHost() {
  const pdf = useSyncExternalStore(subscribeShownPdf, readShownPdf)
  return pdf ? <PdfViewer key={pdf.uri} pdf={pdf} /> : null
}

function traceFailure(cause: string | undefined) {
  const trace = traceTransfer('view')
  trace.stage('launch')
  trace.fail('failed', cause)
}

function PdfViewer({ pdf }: { pdf: ShownPdf }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const insets = useWindowSafeAreaInsets()
  const [position, setPosition] = useState<{ page: number; count: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const { message, showToast } = useTransientToast()
  const { stem, extension } = splitChatFileName(pdf.file.name)
  const openWith = t('chat.botFile.openWith', 'Open with…')

  const openElsewhere = () => {
    presentPdf(pdf.uri).catch((error: unknown) => {
      traceFailure(launchFailureType(error))
      showToast(
        readShellRefusalCode(error) === 'native_pdf_no_viewer'
          ? t('files.pdfPreview.noViewer', 'No app on this phone can open this type of file')
          : t('chat.botFile.openFailed', "Couldn't open the file")
      )
    })
  }
  const save = async () => {
    setSaving(true)
    try {
      const { size } = pdf.file
      const saved = await saveAndroidAttachment(pdf.file, true)
      await rememberDownload(
        { hostId: pdf.hostId, key: downloadKey(pdf.hostId, pdf.request) },
        { ...saved, size }
      )
      markShownPdfSaved()
      showToast(t('downloads.done', 'Download complete'))
    } catch (error) {
      if (readShellRefusalCode(error) !== 'native_save_cancelled') {
        showToast(t('files.filePreviewScreen.saveFailed', 'Unable to save file'))
      }
    }
    setSaving(false)
  }

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={closeShownPdf}
    >
      <View style={[styles.screen, { paddingLeft: insets.left, paddingRight: insets.right }]}>
        <View style={[styles.bar, { paddingTop: insets.top + spacing.sm }]}>
          <ViewerButton
            icon={ChevronLeft}
            label={t('common.back', 'Back')}
            onPress={closeShownPdf}
          />
          <View style={styles.title} accessible accessibilityRole="header">
            <Text style={[styles.name, styles.stem]} numberOfLines={1}>
              {stem}
            </Text>
            <Text style={styles.name}>{extension}</Text>
          </View>
          <ViewerButton icon={ExternalLink} label={openWith} onPress={openElsewhere} />
          {pdf.saved ? (
            <ViewerButton
              icon={Check}
              label={t('downloads.done', 'Download complete')}
              onPress={null}
            />
          ) : (
            <ViewerButton
              icon={Download}
              label={t('chat.attachmentPreview.saveFile', 'Save file')}
              onPress={saving ? null : () => void save()}
            />
          )}
        </View>
        {failed ? (
          <MobileLoadErrorState
            error={t('files.pdfPreview.renderFailed', 'This phone couldn’t draw the PDF.')}
            action={{ label: openWith, onPress: openElsewhere }}
            bottomInset={insets.bottom}
          />
        ) : (
          createElement(pdfPagesView(), {
            style: styles.pages,
            uri: pdf.uri,
            failedLabel: t('files.pdfPreview.pageFailed', 'Couldn’t show this page'),
            bottomInset: insets.bottom + POSITION_SPACE,
            onPageChange: (event) => setPosition(event.nativeEvent),
            onRenderFailure: ({ nativeEvent }) => {
              traceFailure(launchFailureType({ code: nativeEvent.type }))
              if (nativeEvent.fatal) {
                setFailed(true)
              }
            }
          })
        )}
        {position && !failed ? (
          <View
            pointerEvents="none"
            style={[styles.position, { bottom: insets.bottom + spacing.md }]}
          >
            <Text
              style={styles.positionText}
              accessibilityLiveRegion="polite"
              accessibilityLabel={t('files.pdfPreview.position', 'Page {{page}} of {{count}}', {
                page: position.page,
                count: position.count
              })}
            >
              {`${position.page} / ${position.count}`}
            </Text>
          </View>
        ) : null}
        <TransientToast message={message} bottomInset={insets.bottom + POSITION_SPACE} />
      </View>
    </Modal>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bgBase },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm
  },
  title: { flex: 1, minWidth: 0, flexDirection: 'row' },
  name: { color: colors.textPrimary, fontSize: typography.bodySize, fontWeight: '600' },
  stem: { flexShrink: 1 },
  pages: { flex: 1, overflow: 'hidden', backgroundColor: colors.bgRaised },
  position: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  positionText: {
    height: 28,
    lineHeight: 26,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    color: colors.textPrimary,
    backgroundColor: colors.bgRaised,
    fontSize: typography.metaSize,
    fontVariant: ['tabular-nums']
  }
}))
