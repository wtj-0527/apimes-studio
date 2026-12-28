import { useEffect, useMemo, useState } from 'react'
import { Text, View } from 'react-native'
import { MobileStateButton } from '../../components/feedback/MobileStateView'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../platform/file-sharing/file-sharer-contract'
import { useThemedStyles } from '../../theme/themed-styles'
import { chatAttachmentPreviewStylesSheet } from '../preview/mobile-file-preview-styles'
import { formatPreviewByteLength } from '../preview/mobile-file-preview-response'
import { chatFileBaseName } from '../../../../src/shared/native-chat/attachments/chat-file-name'
import { fileOpenKey, takeFileTap } from '../preview/file-open-tap'
import { attachmentDownload, type DownloadState } from './attachment-download'
import { markMobileBotFileSaved } from './mobile-bot-file-downloads'
import { SavedFileActions, useSavedFileOpener } from './SavedFileActions'
import { useOpenOnceSaved } from './use-open-once-saved'

export function DirectDownload({ path }: { path: string }) {
  const styles = useThemedStyles(chatAttachmentPreviewStylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const size = (bytes: number) => formatPreviewByteLength(bytes, t, locale)
  const sharer = useFileSharer()
  const [state, setState] = useState<DownloadState>({ status: 'running' })
  const { saved, note } = useSavedFileOpener(path, sharer)
  const openOnceSaved = useOpenOnceSaved(state.status, saved?.open)
  const keepsFile = !!sharer?.open
  const job = useMemo(
    () =>
      sharer &&
      attachmentDownload(sharer, path, (next) => {
        if (next.status === 'done' && keepsFile) {
          markMobileBotFileSaved(path)
        }
        setState(next)
      }),
    [sharer, path, keepsFile]
  )
  useEffect(() => {
    if (job && takeFileTap(fileOpenKey({ absolutePath: path }))) {
      openOnceSaved()
    }
  }, [job, path, openOnceSaved])
  useEffect(() => {
    void job?.start()
    return () => job?.detach()
  }, [job])
  if (!job) {
    return (
      <Text style={styles.stateText}>
        {t(
          'chat.attachmentPreview.saveNeedsUpdate',
          'Update the mobile app to save attachments, then reopen this file.'
        )}
      </Text>
    )
  }
  if (state.status === 'running') {
    const p = state.progress
    return (
      <>
        <Text style={styles.stateText}>
          {t('chat.attachmentPreview.downloading', 'Downloading')} {p?.percent ?? 0}%
        </Text>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${p?.percent ?? 0}%` }]} />
        </View>
        {p ? (
          <Text style={styles.meta}>
            {size(p.bytes)} / {size(p.total)} ·{' '}
            {t('chat.attachmentPreview.speed', '{{size}}/s', { size: size(p.speed) })}
          </Text>
        ) : null}
        <MobileStateButton label={t('common.cancel', 'Cancel')} onPress={job.cancel} />
      </>
    )
  }
  if (state.status === 'done') {
    return (
      <>
        <Text style={styles.stateText}>
          {note ?? t('chat.attachmentPreview.downloaded', 'Download complete')}
        </Text>
        {saved ? <SavedFileActions name={chatFileBaseName(path)} saved={saved} /> : null}
      </>
    )
  }
  const error = state.status === 'failed' ? state.error : null
  return (
    <>
      <Text style={styles.stateText}>
        {state.status === 'cancelled'
          ? t('chat.attachmentPreview.cancelled', 'Download cancelled')
          : error instanceof FileShareRefusedError
            ? error.message
            : t(
                'chat.attachmentPreview.saveFailed',
                'File not saved. Check the connection, free space and the computer’s file limit, then retry from the start.'
              )}
      </Text>
      <MobileStateButton
        label={t('common.retry', 'Retry')}
        onPress={() => {
          openOnceSaved()
          void job.start()
        }}
      />
    </>
  )
}
