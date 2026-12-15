import { useEffect, useMemo, useState } from 'react'
import { Text, View } from 'react-native'
import { MobileStateButton } from '../../components/feedback/MobileStateView'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../platform/file-sharing/file-sharer-contract'
import { useThemedStyles } from '../../theme/themed-styles'
import { chatAttachmentPreviewStylesSheet } from '../preview/mobile-file-preview-styles'
import { formatPreviewByteLength } from '../preview/mobile-file-preview-response'
import { attachmentDownload, type DownloadState } from './attachment-download'

export function DirectDownload({ path }: { path: string }) {
  const styles = useThemedStyles(chatAttachmentPreviewStylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const size = (bytes: number) => formatPreviewByteLength(bytes, t, locale)
  const sharer = useFileSharer()
  const [state, setState] = useState<DownloadState>({ status: 'running' })
  const job = useMemo(() => sharer && attachmentDownload(sharer, path, setState), [sharer, path])
  useEffect(() => {
    void job?.start()
    return () => job?.cancel()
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
      <Text style={styles.stateText}>
        {t('chat.attachmentPreview.downloaded', 'Download complete')}
      </Text>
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
      <MobileStateButton label={t('common.retry', 'Retry')} onPress={() => void job.start()} />
    </>
  )
}
